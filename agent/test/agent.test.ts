import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Backend } from "@scrip/anoma";
import { addDays } from "@scrip/core";
import { openFile } from "../src/file.ts";
import * as owner from "../src/owner.ts";
import { $, ana, at, ben, dir, fake, HOUR, setup } from "./setup.ts";

test("a month of weekly and monthly pay runs by itself, from the allowance to the payees", async () => {
  const s = await setup("2027-01-05");
  s.add("ana-weekly", "ana", 100, "weekly", "2027-01-08");
  s.add("ben-rent", "ben", 300, "monthly", "2027-01-31");
  for (let day = "2027-01-05"; day <= "2027-02-28"; day = addDays(day, 1)) {
    s.clock.now = at(day, 1);
    const r = await s.live(5, 5 * HOUR);
    assert.deepEqual(r.concerns, [], day);
    assert.deepEqual(r.short, [], day);
  }
  // Ana: 8 Fridays from 8 Jan to 26 Feb. Ben: 31 Jan and 28 Feb.
  assert.deepEqual(await s.gained(), [$(800), $(600)]);
  assert.ok(s.treasury.deposits.length >= 2 && s.treasury.deposits.every((d) => d % $(50) === 0n), "only round amounts show in public");
  assert.ok(s.treasury.draws.every((d) => d.amount % $(50) === 0n));
});

test("a preview sends and moves nothing", async () => {
  const s = await setup();
  s.add("pay", "ana", 100, "weekly", "2027-01-08");
  await s.fund(500);
  const before = fake.submissions;
  const r = await s.agent.round({ live: false });
  assert.deepEqual(r.decisions.map((d) => d.action), ["pay"]);
  assert.equal(fake.submissions, before);
  assert.deepEqual([s.treasury.draws, s.vault.load().journal, s.vault.load().deposits], [[], [], []]);
  await s.agent.round({ live: true });
  const sent = s.vault.load().journal;
  assert.equal(sent[0]!.status, "sent");
  await s.agent.round({ live: false });
  assert.deepEqual(s.vault.load().journal, sent, "not even the records of earlier payments");
});

test("nothing leaves without an approval, and a new address or amount needs a new one", async () => {
  const s = await setup();
  await s.fund(500);
  s.vault.update((st) => owner.addSchedule(st, { id: "pay", payeeId: "ana", label: "", amount: $(50), token: "USDC", repeat: "weekly", start: "2027-01-08" }));
  assert.equal((await s.live()).decisions[0]!.action, "ask");
  assert.deepEqual(s.treasury.draws, [], "and no money is moved for it");
  const seen = owner.review(s.vault.load(), "pay").terms;
  s.vault.update((st) => owner.setAmount(st, "pay", $(60)));
  assert.throws(() => s.vault.update((st) => owner.approve(st, "pay", seen)), /changed since you looked/);
  s.vault.update((st) => owner.approve(st, "pay", owner.review(st, "pay").terms));
  s.vault.update((st) => owner.savePayee(st, { id: "ana", name: "Ana Silva", address: ben.payAddress }));
  const r = await s.live();
  assert.equal(r.decisions[0]!.action, "ask");
  assert.match(r.decisions[0]!.reasons.join(), /changed since you approved/);
  assert.deepEqual(await s.gained(), [0n, 0n]);
});

test("money moves only for payments you approved, and not while everything is paused", async () => {
  const s = await setup();
  s.vault.update((st) => owner.addSchedule(st, { id: "pay", payeeId: "ana", label: "", amount: $(50), token: "USDC", repeat: "weekly", start: "2027-01-08" }));
  await s.live(2);
  assert.deepEqual(s.treasury.draws, []);
  s.vault.update((st) => owner.approve(st, "pay", owner.review(st, "pay").terms));
  s.vault.update((st) => owner.pause(st, undefined, true));
  await s.live(2);
  assert.deepEqual(s.treasury.draws, []);
  s.vault.update((st) => owner.pause(st, undefined, false));
  s.treasury.bnb = 1n;
  assert.match((await s.live()).concerns.join(), /low on BNB/);
  assert.equal(s.treasury.draws.length, 1);
});

test("one approved date is enough to move its money", async () => {
  const s = await setup();
  s.vault.update((st) => {
    owner.addSchedule(st, { id: "pay", payeeId: "ana", label: "", amount: $(50), token: "USDC", repeat: "once", start: "2027-01-08" });
    owner.answer(st, "pay", "pay", "approve", owner.review(st, "pay").terms);
  });
  await s.live(4);
  assert.deepEqual(await s.gained(), [$(50), 0n]);
});

test("money on its way is counted once, and each deposit waits for the one before", async () => {
  const s = await setup("2027-01-06");
  s.add("a", "ana", 100, "once", "2027-01-08");
  fake.mode = "hold";
  await s.live();
  s.add("b", "ben", 200, "once", "2027-01-08");
  await s.live(2);
  assert.equal(s.vault.load().deposits.length, 1, "the first deposit still needs the money in the wallet");
  fake.land(fake.held.splice(0)[0]!);
  fake.mode = "ok";
  fake.indexerLag = 1; // on chain, not yet in the private balance
  await s.live();
  fake.indexerLag = 2;
  await s.live(3);
  assert.deepEqual(s.vault.load().deposits.map((d) => d.amount), [$(150), $(200)]);
  assert.deepEqual((await s.live()).short, []);
  s.clock.now += 2 * HOUR;
  assert.match((await s.live()).concerns.join(), /not in the private balance yet/);
});

test("change locked in a transfer is not mistaken for missing money", async () => {
  const s = await setup();
  s.treasury.contract.USDC = $(1000);
  await s.fund(900);
  s.add("a", "ana", 100, "once", "2027-01-08");
  s.add("b", "ben", 300, "once", "2027-01-10");
  fake.mode = "hold";
  s.treasury.contract.USDC = 0n;
  const r = await s.live(2);
  assert.equal(s.vault.load().journal[0]!.status, "sent");
  assert.deepEqual([r.short, r.concerns], [[], []]);
  s.treasury.contract.USDC = $(1000);
  await s.live();
  assert.deepEqual(s.treasury.draws, []);
});

test("a payment waits when the balance covers it but not the fee", async () => {
  const s = await setup();
  s.add("a", "ana", 100, "once", "2027-01-08");
  await s.fund(100.5);
  s.treasury.contract.USDC = 0n;
  const r = await s.agent.round({ live: true });
  assert.deepEqual([r.decisions[0]!.action, s.vault.load().journal.length], ["wait", 0]);
});

test("a damaged address holds up only its own payment", async () => {
  const s = await setup();
  s.add("a", "ana", 100, "once", "2027-01-08");
  s.add("b", "ben", 50, "once", "2027-01-08");
  await s.fund(500);
  s.vault.update((st) => {
    st.payees[0]!.address = "damaged";
    owner.approve(st, "a", owner.review(st, "a").terms);
  });
  assert.deepEqual((await s.live(2)).decisions.map((d) => d.action), ["ask"]);
  assert.deepEqual(await s.gained(), [0n, $(50)]);
});

test("the owner can approve or turn down a single date", async () => {
  const s = await setup();
  await s.fund(2000);
  s.add("big", "ana", 700, "weekly", "2027-01-08");
  s.add("big2", "ben", 800, "weekly", "2027-01-08");
  assert.deepEqual((await s.live()).decisions.map((d) => d.action), ["ask", "ask"]);
  const say = (id: string, ref: string, a: "approve" | "reject") => s.vault.update((st) => owner.answer(st, ref, id, a, owner.review(st, id).terms, s.clock.now));
  say("big", "big:2027-01-08", "approve");
  say("big2", "big2:2027-01-08", "reject");
  assert.throws(() => say("big", "big:2027-01-09", "approve"), /is not a payment/);
  await s.live(3);
  assert.deepEqual(await s.gained(), [$(700), 0n]);
  assert.throws(() => say("big", "big:2027-01-08", "reject"), /already settled/);
});

test("pressing pause while the fee is being asked still stops the payment", async () => {
  for (const stop of [(st: any) => owner.pause(st, undefined, true), (st: any) => owner.pause(st, "pay", true), (st: any) => owner.cancel(st, "pay"), (st: any) => owner.blockPayee(st, "ana", true), (st: any) => owner.skip(st, "pay", "pay:2027-01-08"), (st: any) => owner.setAmount(st, "pay", 5n)]) {
    const s = await setup();
    s.add("pay", "ana", 100, "weekly", "2027-01-08");
    await s.fund(500);
    const before = fake.submissions;
    const real = Backend.prototype.fee;
    Backend.prototype.fee = async function (...a) { if (s.vault.load().journal.length === 0) s.vault.update(stop); return real.apply(this, a); };
    try {
      assert.match((await s.agent.round({ live: true })).concerns.join(), /just before it was sent/);
    } finally {
      Backend.prototype.fee = real;
    }
    assert.equal(fake.submissions, before);
    assert.deepEqual(s.vault.load().journal, []);
  }
});

test("payments go out at a different hidden time each day, the same after a restart", async () => {
  const s = await setup();
  const times = Array.from({ length: 20 }, (_, i) => addDays("2027-01-08", i)).map((d) => (s.agent.sendTime(d) - at(d, 0)) / HOUR);
  assert.ok(times.every((t) => t >= 8 && t < 18) && Math.max(...times) - Math.min(...times) > 4);
  assert.notDeepEqual(times[0], (await setup()).agent.sendTime("2027-01-08"));
  s.add("pay", "ana", 100, "weekly", "2027-01-08");
  await s.fund(500);
  s.clock.now = s.agent.sendTime("2027-01-08") - 1;
  assert.match((await s.agent.round({ live: true })).decisions[0]!.reasons.join(), /later today/);
  s.clock.now += 1;
  await s.live(2);
  assert.deepEqual(await s.gained(), [$(100), 0n]);
});

test("after a failure, payments are retried one by one and not at once", async () => {
  const s = await setup();
  s.add("a", "ana", 100, "once", "2027-01-08");
  s.add("b", "ben", 50, "once", "2027-01-08");
  await s.fund(500);
  fake.mode = "refuse";
  assert.match((await s.live()).concerns.join(), /not accepted/);
  fake.mode = "ok";
  s.clock.now += 14 * 60_000;
  assert.deepEqual((await s.live()).decisions.map((d) => d.action), ["wait", "wait"]);
  s.clock.now += 2 * 60_000;
  for (let i = 0; i < 5; i++, s.clock.now += 60_000) assert.deepEqual((await s.live()).concerns, [], "waiting for change is not a problem to report");
  assert.deepEqual(s.vault.load().journal.map((t) => [t.items.length, t.status]), [[2, "failed"], [1, "settled"], [1, "settled"]]);
  assert.deepEqual(await s.gained(), [$(100), $(50)]);
});

test("the owner hears early when money will run out, or the allowance is too small", async () => {
  const s = await setup("2027-01-01");
  s.add("pay", "ana", 400, "weekly", "2027-01-08");
  s.treasury.contract.USDC = $(500);
  let r = await s.live();
  assert.deepEqual(r.short, [{ token: "USDC", on: "2027-01-15", missing: $(300) }]);
  assert.deepEqual(s.treasury.draws, [], "too early to move money");
  s.treasury.contract.USDC = $(5000);
  s.treasury.cap = $(100);
  s.clock.now = at("2027-01-06");
  r = await s.live();
  assert.match(r.concerns.join(), /allowance does not cover/);
  assert.deepEqual(r.short, []);
});

test("a deposit that got lost is replaced only once its permit is dead", async () => {
  const s = await setup("2027-01-06");
  s.add("pay", "ana", 400, "weekly", "2027-01-08");
  fake.mode = "hold";
  await s.live();
  assert.equal(s.vault.load().deposits.length, 1);
  await s.live(2);
  assert.equal(s.vault.load().deposits.length, 1);
  const [late] = fake.held.splice(0);
  fake.mode = "ok";
  s.clock.now += 31 * 60_000;
  await s.live();
  assert.deepEqual(s.vault.load().deposits.map((d) => d.status), ["expired", "sent"]);
  assert.equal(fake.land(late!), false);
  await s.live(3);
  assert.deepEqual([s.treasury.draws.length, s.treasury.purse.USDC, s.treasury.deposits.length], [1, 0n, 1], "the money drawn the first time is used");
});

test("a waiting BNB transaction blocks new ones", async () => {
  const s = await setup("2027-01-06");
  s.add("pay", "ana", 400, "weekly", "2027-01-08");
  s.treasury.waiting = true;
  assert.match((await s.live()).concerns.join(), /still waiting/);
  assert.deepEqual(s.treasury.draws, []);
});

test("when AnomaPay is down, nothing is paid and the owner is told", async () => {
  const s = await setup();
  s.add("pay", "ana", 100, "weekly", "2027-01-08");
  fake.indexerStatus = 503;
  const r = await s.live();
  assert.match(r.concerns.join(), /private balance.*503/);
  assert.equal(r.decisions[0]!.action, "wait");
  assert.deepEqual(r.short, [], "an unknown balance is not reported as a shortage");
});

test("records are encrypted, need the right secret, and take one agent at a time", async () => {
  const s = await setup();
  const { path } = s;
  const raw = readFileSync(path);
  for (const word of ["Ana Silva", "payees", ana.payAddress.slice(0, 20)]) assert.ok(!raw.includes(word));
  const other = openFile(path, new Uint8Array(32));
  assert.throws(() => other.load(), /wrong secret/);
  assert.throws(() => other.update(() => {}), /wrong secret/);
  assert.throws(() => s.vault.update((st) => { st.payees = []; throw new Error("stop"); }), /stop/);
  assert.equal(s.vault.load().payees.length, 2);
  s.vault.becomeRunner();
  assert.throws(() => other.becomeRunner(), /already running/);
  other.close();
  s.vault.close();
  const again = openFile(path, s.keys.state);
  again.becomeRunner();
  assert.equal(again.load().payees[0]!.name, "Ana Silva");
  again.close();
});

test("the owner's changes are checked", async () => {
  const s = await setup();
  const bad = (f: Parameters<typeof s.vault.update>[0], why: RegExp) => assert.throws(() => s.vault.update(f), why);
  const x = { id: "x", payeeId: "ana", label: "", amount: $(1), token: "USDC", repeat: "weekly", start: "2027-01-08" } as const;
  bad((st) => owner.savePayee(st, { id: "c", name: "C", address: "0x1111111111111111111111111111111111111111" }), /Pay Address/);
  bad((st) => owner.addSchedule(st, { ...x, payeeId: "nobody" }), /no payee/);
  bad((st) => owner.addSchedule(st, { ...x, start: "2027-02-30" }), /not a real date/);
  s.add("x", "ana", 1, "weekly", "2027-01-08");
  s.vault.update((st) => owner.cancel(st, "x"));
  bad((st) => owner.addSchedule(st, x), /never reused/);
  for (const limits of [{ dailyCap: -1n }, { maxFee: 0n }, { leadDays: 15 }, { leadDays: 1.5 }, { sendFrom: 18, sendTo: 18 }, { sendTo: 25 }]) bad((st) => owner.setLimits(st, limits), /./);
});

test("one yes is enough for a single payment over the limits, and it still keeps to the day's hidden time", async () => {
  const s = await setup("2027-01-10");
  await s.fund(2000);
  await s.add("laptop", "ana", 900, "once", "2027-01-12");
  await s.live();
  s.clock.now = at("2027-01-12", 0);
  assert.equal((await s.live()).decisions[0]!.action, "wait", "approved days ago, so midnight would give the payday away");
  s.clock.now = s.agent.sendTime("2027-01-12") + 1;
  await s.live(3);
  assert.deepEqual(await s.gained(), [$(900), 0n]);
});

test("a repeating payment over the limit still asks each time", async () => {
  const s = await setup("2027-01-12");
  await s.fund(2000);
  await s.add("rent", "ana", 900, "monthly", "2027-01-12");
  assert.equal((await s.live()).decisions[0]!.action, "ask");
});

test("a change in the allowance contract ends up in the list of changes, once", async () => {
  const s = await setup("2027-01-04");
  assert.deepEqual((await s.live()).allowance!.limits.USDC, { cap: $(1000), window: 604_800, until: 0 });
  const before = s.vault.load().log!.length;
  s.treasury.locked = true;
  s.treasury.cap = $(800);
  await s.live(3);
  assert.deepEqual(s.vault.load().log!.slice(before).map((l) => l.text), [
    "The contract now lets Scrip take up to 800 USDC in any 7 days", "The contract now lets Scrip take up to 800 USDT in any 7 days", "The contract was locked: Scrip can take nothing from it",
  ]);
  s.treasury.down = true;
  const r = await s.live();
  assert.equal(r.allowance, undefined, "not known is not the same as no rules");
  s.treasury.down = false;
  await s.live();
  assert.equal(s.vault.load().log!.length, before + 3);
});

test("the report says where the money is", async () => {
  const s = await setup();
  await s.agent.round({ live: false });
  await s.fund(40);
  s.treasury.purse.USDC = $(7);
  const { money, gas } = await s.agent.round({ live: false });
  assert.deepEqual(money!.USDC, { private: $(40), arriving: 0n, wallet: $(7), contract: $(100_000), drawable: $(1000), settling: false });
  assert.equal(gas, 10n ** 18n);
});

test("the owner's changes leave a line each, and a refused one leaves none", async () => {
  const s = await setup();
  const lines = () => s.vault.load().log!.map((l) => l.text);
  const before = lines().length;
  await s.add("pay", "ana", 12.5, "weekly", "2027-01-15");
  s.vault.update((x) => owner.setLimits(x, { perPaymentCap: $(600), leadDays: 3 }));
  assert.throws(() => s.vault.update((x) => owner.setAmount(x, "pay", 0n)));
  assert.deepEqual(lines().slice(before), ["Added a payment: Ana Silva, pay, 12.5 USDC", "Approved Ana Silva, pay, 12.5 USDC", "Limit for one payment: 500 changed to 600"]);
});

test("the command line works end to end without sending anything", () => {
  const cli = (...args: string[]) => {
    const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--disable-warning=DEP0151", join(import.meta.dirname, "../src/cli.ts"), ...args], {
      encoding: "utf8", env: { PATH: process.env["PATH"], SCRIP_SECRET: "11".repeat(32), SCRIP_DB: join(dir, "cli.db") },
    });
    return `${r.stdout}${r.stderr}`.trim();
  };
  assert.match(cli("secret"), /^[0-9a-f]{64}$/);
  assert.match(cli("address"), /0x[0-9a-fA-F]{40}/);
  assert.equal(cli("payee", "ana", "Ana Silva", ana.payAddress), "done");
  assert.equal(cli("add", "rent", "ana", "12.50", "USDT", "monthly", "2027-01-31", "--times", "3"), "done");
  assert.match(cli("approve", "rent"), /12\.5 USDT, monthly from 2027-01-31, 3 payments[\s\S]*first payment to this payee[\s\S]*Not approved yet/);
  assert.match(cli("approve", "rent", "--yes"), /done$/);
  assert.match(cli("limits", "--payment", "20", "--daily", "50", "--hours", "9-17"), /one payment: 20\n.*50\n/);
  assert.match(cli("add", "x", "ana", "1e5", "USDC", "once", "2027-01-31"), /not an amount/);
  assert.match(cli("run", "--once"), /set BSC_RPC_URL first/);
  assert.match(cli("status"), /has not run yet/);
  assert.match(cli("frobnicate"), /unknown command/);
});
