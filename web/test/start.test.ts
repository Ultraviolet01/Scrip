// Runs the whole of Scrip the way a host would: one command, settings in the environment.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { after, test } from "node:test";

const folder = mkdtempSync(`${tmpdir()}/scrip-start-`), PORT = 4700 + (process.pid % 200);
after(() => rmSync(folder, { recursive: true, force: true }));

/** An address where nobody answers, so no test ever reaches a real service. */
const SILENT = "http://127.0.0.1:9";
const SETTINGS = { SCRIP_SECRET: "66".repeat(32), SCRIP_PASSWORD: "correct horse battery", SCRIP_DB: `${folder}/scrip.db`, PORT: `${PORT}`, BSC_RPC_URL: SILENT, ANOMA_BACKEND_URL: SILENT, ANOMA_INDEXER_URL: SILENT };

class Host {
  printed = "";
  readonly #scrip: ChildProcess;
  readonly exit: Promise<unknown[]>;
  constructor(changes: Partial<Record<keyof typeof SETTINGS | "SCRIP_AGENT", string>> = {}) {
    this.#scrip = spawn(process.execPath, [resolve(import.meta.dirname, "../server/start.ts")], { env: { PATH: process.env["PATH"], ...SETTINGS, ...changes } });
    this.exit = once(this.#scrip, "close");
    this.#scrip.stdout?.on("data", (text) => (this.printed += text));
    this.#scrip.stderr?.on("data", (text) => (this.printed += text));
  }
  async waitFor(words: string): Promise<void> {
    const patience = AbortSignal.timeout(20_000);
    while (!this.printed.includes(words)) {
      if (patience.aborted) assert.fail(`never printed "${words}", only: ${this.printed}`);
      await new Promise((go) => setTimeout(go, 50));
    }
  }
  /** What a host does when it wants a program gone. */
  async askToStop(): Promise<unknown> {
    this.#scrip.kill("SIGTERM");
    return (await this.exit)[0];
  }
}

test("one command runs the dashboard and the agent, and both stop cleanly when the host asks", async () => {
  const host = new Host({ SCRIP_AGENT: "preview" });
  await Promise.all([host.waitFor("dashboard: http"), host.waitFor("Z preview: 0 to pay")]);
  const stranger = await fetch(`http://127.0.0.1:${PORT}/api/view`);
  assert.equal(stranger.status, 401, "nobody sees anything without the password");
  assert.equal(await host.askToStop(), 0);
});

test("the agent stays off until it is asked for", async () => {
  const host = new Host();
  await host.waitFor("dashboard: http");
  assert.ok(host.printed.includes("the agent is off"));
  assert.equal(await host.askToStop(), 0);
});

test("a wrong setting stops everything and not only half of it", async () => {
  const [misspelt] = await new Host({ SCRIP_AGENT: "Live" }).exit;
  assert.equal(misspelt, 1);
  const open = new Host({ SCRIP_PASSWORD: "" });
  assert.equal((await open.exit)[0], 1);
  assert.ok(open.printed.includes("set SCRIP_PASSWORD first"));
});
