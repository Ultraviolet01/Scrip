import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "@scrip/core";
import * as owner from "../src/owner.ts";
import { $, at, DAY, fake, setup } from "./setup.ts";

const allPaid = (s: Awaited<ReturnType<typeof setup>>) => s.vault.load().journal.filter((t) => t.status === "settled").flatMap((t) => t.items).length === 5;

test("with crashes and an unreliable service, everyone is paid every date exactly once", async () => {
  let crashes = 0, attempts = 0, refusedDuplicates = 0;
  for (let run = 1; run <= 12; run++) {
    let seed = run * 104729;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const s = await setup("2027-01-07");
    s.add("ana-weekly", "ana", 100, "weekly", "2027-01-08", { end: { after: 3 } });
    s.add("ben-bill", "ben", 70, "biweekly", "2027-01-08", { end: { after: 2 } });
    const update = s.vault.update.bind(s.vault);
    let trouble = true;
    // A crash just before or just after the records are saved.
    s.vault.update = ((f: any) => {
      const c = trouble ? random(20) : 9;
      if (c === 0) { crashes++; throw new Error("crash"); }
      const r = update(f);
      if (c === 1) { crashes++; throw new Error("crash"); }
      return r;
    }) as typeof s.vault.update;
    for (let day = "2027-01-07"; day <= "2027-02-05" && !(day > "2027-01-27" && allPaid(s)); day = addDays(day, 1)) {
      trouble = day <= "2027-01-27";
      // Every other run has plenty of private money, in ever new notes: being short would hide an agent that pays twice.
      if (run % 2 && random(2) === 0) await s.fund(60 + random(200));
      for (const hour of [2, 9, 13, 18, 19, 20, 22]) {
        s.clock.now = at(day, hour);
        fake.mode = trouble ? (["ok", "ok", "ok", "hold", "fail", "drop-after", "drop-before", "refuse"] as const)[random(8)]! : "ok";
        const answerAll = s.vault.load().report?.decisions.filter((d) => d.action === "ask") ?? [];
        for (const d of answerAll) try { update((st) => owner.answer(st, d.ref, d.scheduleId, "approve", owner.review(st, d.scheduleId).terms)); } catch {}
        await s.agent.round({ live: true }).catch(() => {});
        if (fake.held.length && random(4) === 0 && !fake.land(fake.held.splice(random(fake.held.length), 1)[0]!)) refusedDuplicates++;
      }
    }
    for (const t of fake.held.splice(0)) if (!fake.land(t)) refusedDuplicates++;
    attempts += s.vault.load().journal.length;
    assert.deepEqual(await s.gained(), [$(300), $(140)], `run ${run}`);
    for (const d of s.treasury.draws) assert.ok(s.treasury.draws.filter((o) => o.at <= d.at && d.at - o.at < 7 * DAY).reduce((n, o) => n + o.amount, 0n) <= $(1000));
  }
  // 12 runs of 5 payments: more than 60 attempts means many had to be tried again.
  assert.ok(crashes > 50 && attempts > 60 && refusedDuplicates > 10, `too easy: ${crashes} crashes, ${attempts} attempts, ${refusedDuplicates} refused duplicates`);
});
