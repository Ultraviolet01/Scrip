import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "scrip-start-"));
const nowhere = "http://127.0.0.1:9";

/** Starts everything as a host would and collects what it says. */
function start(env: Record<string, string>) {
  const p = spawn(process.execPath, [join(import.meta.dirname, "../server/start.ts")], {
    env: { PATH: process.env["PATH"], PORT: "4789", SCRIP_DB: join(dir, "scrip.db"), SCRIP_SECRET: "66".repeat(32), SCRIP_PASSWORD: "correct horse battery", BSC_RPC_URL: nowhere, ANOMA_BACKEND_URL: nowhere, ANOMA_INDEXER_URL: nowhere, ...env },
  });
  let said = "";
  for (const o of [p.stdout, p.stderr]) o.on("data", (d) => (said += d));
  const ended = new Promise<number | null>((r) => p.on("close", r));
  const until = async (what: RegExp) => {
    for (let i = 0; i < 200 && !what.test(said); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(said, what);
  };
  return { p, ended, until, said: () => said };
}

test("the dashboard and the agent start together and stop cleanly when the host asks", async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const both = start({ SCRIP_AGENT: "preview" });
  await both.until(/dashboard: http/);
  await both.until(/Z preview: 0 to pay/);
  assert.equal((await fetch("http://127.0.0.1:4789/api/view")).status, 401);
  both.p.kill("SIGTERM");
  assert.equal(await both.ended, 0);

  const quiet = start({});
  await quiet.until(/dashboard: http/);
  assert.match(quiet.said(), /the agent is off/);
  quiet.p.kill("SIGTERM");
  assert.equal(await quiet.ended, 0);

  const typo = start({ SCRIP_AGENT: "Live" });
  assert.equal(await typo.ended, 1);
  const noPassword = start({ SCRIP_PASSWORD: "" });
  assert.equal(await noPassword.ended, 1, "when the dashboard cannot run, everything stops");
  assert.match(noPassword.said(), /set SCRIP_PASSWORD first/);
});
