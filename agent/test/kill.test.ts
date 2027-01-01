// The agent runs as a process of its own and is killed without warning at every step of its work.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { Fake } from "../../anoma/test/fake.ts";
import { $, HOUR, setup } from "./setup.ts";

const SUBMIT = "/api/v1/transactions/bsc";

/** Kill when this request arrives: before it is carried out, or after, without the agent hearing the answer. */
interface Kill { at: number; done: boolean }

/** Runs the agent for a few rounds. Everything it asks passes here and is counted. */
async function runAgent(s: Awaited<ReturnType<typeof setup>>, on: Fake, kill?: Kill): Promise<{ asked: string[]; killed: boolean; output: string }> {
  const asked: string[] = [];
  let last: Promise<unknown> = Promise.resolve();
  const answer = async (url: string, body: string): Promise<[number, string]> => {
    const [, , name, method] = url.split("/");
    if (!url.startsWith("/rpc/")) {
      const r = await fetch(on.url + url, body ? { method: "POST", body } : {});
      return [r.status, await r.text()];
    }
    const { now, args } = JSON.parse(body, (_, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
    s.clock.now = now;
    const target = (name === "chain" ? on : s.treasury) as any;
    try {
      return [200, JSON.stringify({ result: await target[method!](...args) }, (_, v) => (typeof v === "bigint" ? `${v}n` : v))];
    } catch (e) {
      return [200, JSON.stringify({ error: (e as Error).message })];
    }
  };
  const gate = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const at = asked.push(req.url!.replace(/^\/tags\/.*/, "/tags").replace(/[0-9a-f-]{36}$/, "id")) - 1;
      const hit = kill?.at === at;
      if (hit && !kill.done) return void child.kill("SIGKILL");
      last = answer(req.url!, body).then(([status, text]) => (hit ? void child.kill("SIGKILL") : void res.writeHead(status).end(text)));
    });
  });
  await new Promise<void>((r) => gate.listen(0, "127.0.0.1", r));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--disable-warning=DEP0151", join(import.meta.dirname, "child.ts"), `http://127.0.0.1:${(gate.address() as AddressInfo).port}`, s.path, s.secret, String(s.clock.now), "4"]);
  let output = "";
  for (const o of [child.stdout, child.stderr]) o.on("data", (d) => (output += d));
  const [code, signal] = await new Promise<[number | null, string | null]>((r) => child.on("close", (c, sig) => r([c, sig])));
  await last;
  gate.closeAllConnections();
  gate.close();
  assert.ok(code === 0 || signal === "SIGKILL", output);
  return { asked, killed: signal === "SIGKILL", output };
}

/** Two people due today, one more next week, and no private money yet: the agent has to move it first. */
async function payday(on: Fake) {
  const s = await setup("2027-01-08", on);
  s.add("ana-weekly", "ana", 100, "weekly", "2027-01-08", { end: { after: 2 } });
  s.add("ben-bill", "ben", 70, "once", "2027-01-08");
  return s;
}

test("killed at every step, it picks up where it was and pays everyone exactly once", async (t) => {
  const services = await Promise.all([0, 1, 2, 3].map(() => Fake.start()));
  t.after(() => services.forEach((f) => f.stop()));
  const on = services[0]!;
  const plain = await payday(on);
  const { asked } = await runAgent(plain, on);
  assert.deepEqual(await plain.gained(), [$(100), $(70)], "without a kill, four rounds pay both");

  assert.equal(asked.filter((a) => a === SUBMIT).length, 2, "one deposit and one payment");

  // A question changes nothing, so for those one moment is enough.
  const kills = asked.flatMap((a, at): Kill[] => (a === SUBMIT || /draw|allowPermit2/.test(a) ? [{ at, done: false }, { at, done: true }] : [{ at, done: false }]));

  const queue = kills.entries();
  const failed: unknown[] = [];
  await Promise.all(services.map(async (service) => {
    for (const [i, kill] of queue) try {
      if (failed.length) return;
      const s = await payday(service), label = `killed ${kill.done ? "after" : "before"} step ${kill.at}, ${asked[kill.at]}`;
      const first = await runAgent(s, service, kill);
      assert.ok(first.killed, label);
      // Every third time it is killed again, soon after the restart.
      if (i % 3 === 0) await runAgent(s, service, { at: (i * 7) % 23, done: i % 2 === 0 });
      // A permit nobody used has to run out first, which takes half an hour.
      let paid: bigint[] = [];
      for (let tries = 0; tries < 3 && !paid[0]; tries++) {
        s.clock.now += HOUR;
        await runAgent(s, service);
        paid = await s.gained();
      }
      assert.deepEqual(paid, [$(100), $(70)], label);
      // Being short of money would hide an agent that wants to pay again, so now there is plenty.
      await s.fund(1000);
      await s.live(4);
      assert.deepEqual(await s.gained(), [$(100), $(70)], `${label}, with plenty of money`);
      s.vault.close();
    } catch (e) {
      failed.push(e);
    }
  }));
  if (failed.length) throw failed[0];
});
