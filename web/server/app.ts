// The dashboard's server: one owner, one password. It shows and changes the agent's records
// and never sends money itself.

import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { TelegramError, type State, type Vault } from "@scrip/agent";
import { toJson } from "@scrip/agent/records";
import { act } from "../src/model/act.ts";
import { checkReadRequest, MAX_FILE } from "../src/model/read.ts";
import { view, type Addresses } from "../src/model/view.ts";
import type { AlertDesk } from "./alerts.ts";
import { ReadError, type Reader } from "./claude.ts";

export const MIN_PASSWORD = 16;
const SESSION_MS = 12 * 3_600_000;
const MAX_BODY = 200_000;
/** Each guess is slow and they wait for each other, so a long password cannot be guessed. */
const GUESS_MS = 500;
const MAX_WAITING = 20;
/** Invoices Claude reads in a day, so a mistake cannot run up a bill. */
const READS_A_DAY = 100;

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

/** Sent with every page and answer. */
export const HEADERS = {
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
};

class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AppOptions {
  vault: Vault;
  password: string;
  addresses: Addresses;
  /** The built pages. Left out where something else serves them. */
  dist?: string;
  /** Has Claude read an invoice. Without it, that is not offered. */
  reader?: Reader;
  alerts?: AlertDesk;
  now?: () => number;
  guessMs?: number;
}

export const isLocal = (host: string | undefined) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host ?? "");

export function createApp({ vault, password, addresses, dist, reader, alerts, now = Date.now, guessMs = GUESS_MS }: AppOptions): Server {
  if (password.length < MIN_PASSWORD) throw new Error(`the dashboard password must be at least ${MIN_PASSWORD} characters`);
  const salt = randomBytes(16);
  const hash = (p: string) => promisify(scrypt)(p, salt, 32) as Promise<Buffer>;
  const right = hash(password);
  const files = new Set(dist && existsSync(dist) ? readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)) : []);
  let guesses: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const show = () => ({ ...view(vault.load(), now(), addresses), ...(reader ? { claude: true } : {}) });

  // Only fingerprints are kept. They depend on the password, so a new password signs everyone out.
  const fingerprint = (token: string) => createHmac("sha256", password).update(token).digest("hex");
  const tokenOf = (req: IncomingMessage) => /(?:^|;\s*)scrip=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie ?? "")?.[1];
  const signedIn = (req: IncomingMessage) => {
    const token = tokenOf(req);
    return Boolean(token && (vault.load().sessions?.[fingerprint(token)] ?? 0) > now());
  };
  const cookie = (req: IncomingMessage, value: string, seconds: number) => `scrip=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${isLocal(req.headers.host) ? "" : "; Secure"}`;

  function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    res.writeHead(status, { ...HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store", ...headers }).end(toJson(body));
  }

  async function body(req: IncomingMessage, max = MAX_BODY): Promise<unknown> {
    if (!/^application\/json(;|$)/.test(req.headers["content-type"] ?? "")) throw new Refused(415, "send JSON");
    // Another site cannot read our answers, and with this it cannot make changes either.
    const origin = req.headers.origin;
    if (origin && !(URL.canParse(origin) && new URL(origin).host === req.headers.host)) throw new Refused(403, "this request came from another site");
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > max) throw new Refused(413, "that is too long");
      parts.push(part);
    }
    try {
      return JSON.parse(Buffer.concat(parts).toString("utf8"));
    } catch {
      throw new Refused(400, "that is not JSON");
    }
  }

  async function signIn(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const given = ((await body(req)) as { password?: unknown } | null)?.password;
    if (typeof given !== "string") throw new Refused(400, "type the password");
    if (!isLocal(req.headers.host) && req.headers["x-forwarded-proto"] !== "https") throw new Refused(400, "open this page over https first, or the password could be read on the way");
    if (waiting >= MAX_WAITING) throw new Refused(429, "too many attempts; try again in a moment");
    waiting++;
    const check = guesses.then(async () => {
      const ok = timingSafeEqual(await hash(given), await right);
      if (!ok) await new Promise((r) => setTimeout(r, guessMs));
      return ok;
    });
    guesses = check.catch(() => {}).finally(() => waiting--);
    if (!(await check)) throw new Refused(401, "that password is not right");
    const token = randomBytes(32).toString("base64url");
    vault.update((s) => {
      const open = Object.entries(s.sessions ?? {}).filter(([, until]) => until > now());
      s.sessions = Object.fromEntries([...open, [fingerprint(token), now() + SESSION_MS]]);
    });
    send(res, 200, { ok: true }, { "Set-Cookie": cookie(req, token, SESSION_MS / 1000) });
  }

  async function api(path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (path === "/api/login" && req.method === "POST") return signIn(req, res);
    if (!signedIn(req)) throw new Refused(401, "sign in first");
    if (path === "/api/view" && req.method === "GET") return send(res, 200, show());
    if (path === "/api/act" && req.method === "POST") {
      const request = await body(req);
      let added: string | undefined;
      try {
        added = vault.update((s) => act(s, request, now()));
      } catch (e) {
        throw new Refused(400, e instanceof Error ? e.message : "that did not work");
      }
      return send(res, 200, { ...(added ? { added } : {}), view: show() });
    }
    if (path === "/api/read" && req.method === "POST") {
      if (!reader) throw new Refused(404, "Claude is not set up on this server");
      const request = await body(req, MAX_FILE + 1000);
      const day = Math.floor(now() / 86_400_000), count = (s: State) => (s.reads?.day === day ? s.reads.count : 0);
      if (count(vault.load()) >= READS_A_DAY) throw new Refused(429, `Claude has read ${READS_A_DAY} invoices today; more tomorrow`);
      try {
        const checked = checkReadRequest(request);
        vault.update((s) => void (s.reads = { day, count: count(s) + 1 }));
        return send(res, 200, await reader(checked));
      } catch (e) {
        if (e instanceof ReadError) throw new Refused(502, e.message);
        if (e instanceof Error && e.constructor === Error) throw new Refused(400, e.message);
        throw e;
      }
    }
    if (path === "/api/alerts" && req.method === "POST") {
      if (!alerts) throw new Refused(404, "alerts are not set up on this server");
      const request = (await body(req)) as { do?: unknown; token?: unknown } | null;
      try {
        switch (request?.do) {
          case "connect": return send(res, 200, await alerts.connect(typeof request.token === "string" ? request.token : ""));
          case "check": return send(res, 200, { on: await alerts.check() });
          case "test": return send(res, 200, (await alerts.test(), { ok: true }));
          case "off": return send(res, 200, (alerts.off(), { ok: true }));
          default: throw new Refused(400, "unknown request");
        }
      } catch (e) {
        if (e instanceof TelegramError) throw new Refused(502, e.message);
        if (e instanceof Error && e.constructor === Error) throw new Refused(400, e.message);
        throw e;
      }
    }
    if (path === "/api/logout" && req.method === "POST") {
      const request = (await body(req)) as { everywhere?: unknown } | null;
      vault.update((s) => {
        if (request?.everywhere === true) delete s.sessions;
        else delete s.sessions?.[fingerprint(tokenOf(req)!)];
      });
      return send(res, 200, { ok: true }, { "Set-Cookie": cookie(req, "", 0) });
    }
    throw new Refused(404, "there is nothing here");
  }

  function page(path: string, req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== "GET" && req.method !== "HEAD") throw new Refused(405, "only GET");
    // Served from a fixed list, so no path can reach outside it.
    const wanted = join(dist ?? "", path);
    const file = files.has(wanted) ? wanted : extname(path) ? undefined : join(dist ?? "", "index.html");
    if (!file || !files.has(file)) throw new Refused(404, files.size ? "there is nothing here" : "the pages are not built yet: run npm run web");
    res.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
    if (req.method === "HEAD") return void res.end();
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }

  return createServer((req, res) => {
    (async () => {
      const { pathname } = new URL(req.url ?? "/", "http://here");
      if (pathname.startsWith("/api/")) await api(pathname, req, res);
      else page(pathname, req, res);
    })().catch((e) => {
      if (res.headersSent) return void res.destroy();
      if (e instanceof Refused) return send(res, e.status, { error: e.message }, { Connection: "close" });
      // The cause may hold private details, so it goes to neither the browser nor the log.
      console.error(`a request to the dashboard failed: ${e instanceof Error ? e.name : "unknown"}`);
      send(res, 500, { error: "something went wrong on the server" }, { Connection: "close" });
    });
  });
}
