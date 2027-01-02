// Scrip on Cloudflare Workers: the dashboard and the agent in one object with its own storage.

import { extname } from "node:path";
import { handleAsNodeRequest } from "cloudflare:node";
import { DurableObject } from "cloudflare:workers";
import compiled from "@anomaorg/arm-bindings/generated/web/wasm-bindgen/index_bg.wasm";
import { agentMode, deriveKeys, need, openAgent, restMs, Vault } from "@scrip/agent";
import { startSdk } from "@scrip/anoma";
import { alertDesk } from "@scrip/web/server/alerts";
import { HEADERS, isLocal } from "@scrip/web/server/app";
import { openDashboard } from "@scrip/web/server/open";
import { cloudDrawer } from "./drawer.ts";

interface Settings {
  SCRIP: { idFromName(name: string): unknown; get(id: unknown): Pick<Scrip, "fetch" | "tick"> };
  PAGES: { fetch(request: Request | URL): Promise<Response> };
  [name: string]: unknown;
}

/** Only inside this worker. */
const PORT = 8080;
/** The clock that wakes us is not exact. */
const EARLY_MS = 20_000;

const reason = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0]! : "failed");

export class Scrip extends DurableObject<Settings> {
  #parts: ReturnType<Scrip["open"]> | undefined;
  #busy = false;

  /** Cloudflare may stop the object at any time and starts it again when needed, so nothing that matters is only in memory. */
  #open() {
    return (this.#parts ??= this.open().catch((e) => {
      this.#parts = undefined;
      throw e;
    }));
  }

  private async open() {
    const env = (name: string) => (typeof this.env[name] === "string" && this.env[name]) || undefined;
    const keys = deriveKeys(need(env, "SCRIP_SECRET")), mode = agentMode(env("SCRIP_AGENT"));
    await startSdk(compiled);
    const vault = new Vault(cloudDrawer(this.ctx.storage), keys.state);
    vault.load(); // a wrong secret should stop us here
    const alerts = alertDesk(vault, Date.now, undefined, 1);
    (await openDashboard(vault, keys, env, alerts)).listen(PORT);
    return { vault, alerts, mode, round: mode === "off" ? undefined : await openAgent(vault, keys, env) };
  }

  async fetch(request: Request): Promise<Response> {
    try {
      await this.#open();
    } catch (e) {
      console.error(`Scrip cannot start: ${reason(e)}`);
      return Response.json({ error: `Scrip cannot start: ${reason(e)}` }, { status: 503, headers: HEADERS });
    }
    return handleAsNodeRequest(PORT, request);
  }

  /** Called every minute. */
  async tick(): Promise<void> {
    if (this.#busy) return; // the last round is still going
    this.#busy = true;
    try {
      const { vault, alerts, mode, round } = await this.#open();
      const s = vault.load();
      if (round && Date.now() - (s.report?.at ?? 0) >= restMs(s) - EARLY_MS) {
        await round(mode === "live").catch((e) => console.error(`this round broke off and is tried again: ${reason(e)}`));
      }
      await alerts.look();
    } catch (e) {
      console.error(`could not run: ${reason(e)}`);
    } finally {
      this.#busy = false;
    }
  }
}

const scrip = (env: Settings) => env.SCRIP.get(env.SCRIP.idFromName("scrip"));

async function page(request: Request, url: URL, env: Settings): Promise<Response> {
  const headers = new Headers(HEADERS);
  if (request.method !== "GET" && request.method !== "HEAD") return Response.json({ error: "only GET" }, { status: 405, headers });
  let found = await env.PAGES.fetch(request);
  // Every page of the dashboard is the same file.
  if (found.status === 404 && !extname(url.pathname)) found = await env.PAGES.fetch(new URL("/index.html", url));
  if (!found.ok && found.status !== 304) return Response.json({ error: "there is nothing here" }, { status: 404, headers });
  for (const name of ["Content-Type", "ETag"]) if (found.headers.get(name)) headers.set(name, found.headers.get(name)!);
  headers.set("Cache-Control", url.pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
  return new Response(request.method === "HEAD" ? null : found.body, { status: found.status, headers });
}

export default {
  async fetch(request: Request, env: Settings): Promise<Response> {
    const url = new URL(request.url);
    if (url.protocol === "http:" && !isLocal(url.host)) return Response.redirect(`https://${url.host}${url.pathname}${url.search}`, 308);
    if (!url.pathname.startsWith("/api/")) return page(request, url, env);
    const headers = new Headers(request.headers);
    headers.set("X-Forwarded-Proto", url.protocol.slice(0, -1)); // ours, whatever the visitor claims
    return scrip(env).fetch(new Request(request, { headers }));
  },
  async scheduled(_: unknown, env: Settings): Promise<void> {
    await scrip(env).tick();
  },
};
