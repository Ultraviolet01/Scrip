// What happens on bad days: the agent was off, a service was down, or money ran low.

import assert from "node:assert/strict";
import { test } from "node:test";
import { keepGoing } from "../src/loop.ts";
import * as owner from "../src/owner.ts";
import { $, at, DAY, fake, HOUR, setup } from "./setup.ts";

const states = (s: Awaited<ReturnType<typeof setup>>) => s.vault.load().journal.map((t) => t.status);

test("off over payday: one late payment goes out at once, and the next keeps its day", async () => {
  const s = await setup("2027-01-04");
  s.add("pay", "ana", 100, "weekly", "2027-01-08", { end: { after: 2 } });
  await s.live();
  assert.deepEqual(s.treasury.draws, [], "too early to move money");
  s.clock.now = at("2027-01-11", 3);
  await s.live(3);
  assert.deepEqual(await s.gained(), [$(100), 0n]);
  s.clock.now = at("2027-01-14", 23);
  await s.live(3);
  assert.deepEqual(await s.gained(), [$(100), 0n]);
  s.clock.now = at("2027-01-15");
  await s.live(3);
  assert.deepEqual(await s.gained(), [$(200), 0n]);
});

test("off for two paydays: nothing is paid until the owner has answered each", async () => {
  const s = await setup("2027-01-04");
  s.add("pay", "ana", 100, "weekly", "2027-01-08", { end: { after: 3 } });
  s.clock.now = at("2027-01-18");
  let r = await s.live(3);
  assert.deepEqual(r.decisions.map((d) => [d.action, d.reasons[0]]), [["ask", "2 payments were missed"], ["ask", "2 payments were missed"]]);
  assert.deepEqual(await s.gained(), [0n, 0n]);
  s.vault.update((st) => {
    const { terms } = owner.review(st, "pay");
    owner.answer(st, r.decisions[0]!.ref, "pay", "reject", terms, s.clock.now);
    owner.answer(st, r.decisions[1]!.ref, "pay", "approve", terms, s.clock.now);
  });
  await s.live(4);
  assert.deepEqual(await s.gained(), [$(100), 0n]);
  s.clock.now = at("2027-01-22");
  r = await s.live(4);
  assert.deepEqual(await s.gained(), [$(200), 0n]);
});

test("off for days right after sending: the payment is found through its change, even when the chain's history is gone", async () => {
  const s = await setup("2027-01-08");
  await s.fund(500);
  s.add("pay", "ana", 100, "weekly", "2027-01-08", { end: { after: 2 } });
  fake.mode = "drop-after"; // it lands, but the agent never hears
  await s.agent.round({ live: true });
  assert.deepEqual(states(s), ["sent"]);
  Object.assign(fake, { mode: "ok", history: false });
  s.clock.now += 5 * DAY;
  const r = await s.live();
  assert.deepEqual([states(s), r.concerns], [["settled"], []]);
  s.clock.now = at("2027-01-15");
  await s.live(3);
  assert.deepEqual(await s.gained(), [$(200), 0n]);
});

test("AnomaPay down for two days: paid without asking when it is back", async () => {
  const s = await setup("2027-01-08");
  await s.fund(500);
  s.add("pay", "ana", 100, "once", "2027-01-08");
  fake.indexerStatus = 503;
  const r = await s.live(24, 2 * HOUR);
  assert.deepEqual([r.decisions.map((d) => d.action), states(s)], [["wait"], []]);
  fake.indexerStatus = 200;
  await s.live(3);
  assert.deepEqual([await s.gained(), states(s)], [[$(100), 0n], ["settled"]]);
});

test("AnomaPay takes payments and never answers: three tries, then the owner decides, and it is paid once", async () => {
  const s = await setup("2027-01-08");
  await s.fund(500);
  s.add("pay", "ana", 100, "once", "2027-01-08");
  fake.mode = "drop-before";
  const r = await s.live(24, 2 * HOUR);
  assert.deepEqual([states(s), r.decisions.map((d) => d.reasons)], [["failed", "failed", "failed"], [["failed 3 times"]]]);
  fake.mode = "ok";
  await s.live(5, 2 * HOUR);
  assert.deepEqual(await s.gained(), [0n, 0n], "not without an answer");
  s.vault.update((st) => owner.answer(st, r.decisions[0]!.ref, "pay", "approve", owner.review(st, "pay").terms, s.clock.now));
  await s.live(5, 2 * HOUR);
  assert.deepEqual([await s.gained(), states(s).at(-1)], [[$(100), 0n], "settled"]);
});

test("BNB Chain down: private money still pays, and nothing is sent twice", async () => {
  const s = await setup("2027-01-08");
  await s.fund(500);
  s.add("pay", "ana", 100, "weekly", "2027-01-08", { end: { after: 1 } });
  s.treasury.down = true;
  const outcome = fake.outcome;
  fake.outcome = async () => { throw new Error("no answer"); };
  const r = await s.live(20, HOUR);
  fake.outcome = outcome;
  assert.deepEqual([await s.gained(), states(s)], [[$(100), 0n], ["sent"]]);
  assert.match(r.concerns.join(), /could not be asked/);
  s.treasury.down = false;
  await s.live(2);
  assert.deepEqual([await s.gained(), states(s)], [[$(100), 0n], ["settled"]]);
});

test("money for only some: the critical payment goes first, the rest follows when there is more", async () => {
  const s = await setup("2027-01-08");
  s.add("bill", "ben", 70, "once", "2027-01-08");
  s.add("rent", "ana", 100, "once", "2027-01-08", { critical: true });
  s.treasury.contract.USDC = $(120);
  let r = await s.live(4);
  assert.deepEqual(await s.gained(), [$(100), 0n]);
  assert.deepEqual(r.short.map((x) => x.token), ["USDC"]);
  assert.match(r.decisions.map((d) => d.reasons).join(), /not enough private USDC/);
  s.treasury.contract.USDC += $(300);
  r = await s.live(4);
  assert.deepEqual([await s.gained(), r.short, r.decisions], [[$(100), $(70)], [], []]);
});

test("the last money is used even when it is not a round amount, but crumbs are left alone", async () => {
  const s = await setup("2027-01-08");
  s.add("pay", "ana", 30, "once", "2027-01-08");
  s.treasury.contract.USDC = $(0.5);
  await s.live(3);
  assert.deepEqual(s.treasury.draws, []);
  s.treasury.contract.USDC = $(32);
  const r = await s.live(4);
  assert.deepEqual([await s.gained(), r.concerns], [[$(30), 0n], []]);
});

test("no BNB for network fees: what is private still pays, the rest waits for a refill", async () => {
  const s = await setup("2027-01-08");
  await s.fund(101);
  s.add("a", "ana", 100, "once", "2027-01-08");
  s.add("b", "ben", 70, "once", "2027-01-08");
  s.treasury.bnb = 0n;
  const r = await s.live(3);
  assert.deepEqual(await s.gained(), [$(100), 0n]);
  assert.match(r.concerns.join(), /low on BNB/);
  s.treasury.bnb = 10n ** 17n;
  await s.live(4);
  assert.deepEqual(await s.gained(), [$(100), $(70)]);
});

test("a round that breaks off does not end the agent", async () => {
  const stop = new AbortController(), log: string[] = [];
  let rounds = 0;
  await keepGoing(stop.signal, async () => {
    if (++rounds < 3) throw new Error("database or disk is full\nmore");
    stop.abort();
    return 60_000;
  }, 1, (line) => log.push(line));
  assert.deepEqual([rounds, log], [3, Array(2).fill("this round broke off and is tried again: database or disk is full")]);
});
