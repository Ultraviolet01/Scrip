import assert from "node:assert/strict";
import { test } from "node:test";
import { decideRound, type RoundInput } from "./decide.ts";
import { ada, approved, at, north, round, schedule, usd } from "./fixtures.ts";
import { forecast } from "./forecast.ts";
import { markFailed, markSettled, prepare, type Journal } from "./journal.ts";
import { terms } from "./schedule.ts";

const only = (x: Partial<RoundInput> = {}) => {
  const d = decideRound(round(x));
  assert.equal(d.length, 1, JSON.stringify(d.map((i) => i.ref)));
  return d[0]!;
};
const settle = (j: Journal, ref: string, due: string, x: { failed?: boolean; now?: number; amount?: bigint; scheduleId?: string } = {}): Journal => {
  const id = `t${j.length}`;
  const item = { ref, scheduleId: x.scheduleId ?? ref.split(":")[0]!, payeeId: "ada", address: ada.address, amount: x.amount ?? usd(500), token: "USDC" as const, due, ownerApproved: false };
  const p = prepare(j, { id, items: [item], notes: [x.failed ? "same-note" : `n${j.length}`], now: x.now ?? at(due) });
  return x.failed ? markFailed(p, id, "x") : markSettled(p, id, "0x");
};

test("an approved payment is paid on its day, to the approved address, and not before", () => {
  assert.deepEqual(decideRound(round({ now: at("2027-01-14", "23:59") })), []);
  const d = only();
  assert.equal(d.action, "pay");
  assert.equal(d.address, ada.address);
});

test("the next month is paid without asking again", () => {
  const journal = settle([], "ada-pay:2027-01", "2027-01-15");
  assert.deepEqual(decideRound(round({ journal })), []);
  const d = only({ journal, now: at("2027-02-15") });
  assert.equal(d.action, "pay");
  assert.equal(d.ref, "ada-pay:2027-02");
});

test("a new schedule asks first, and so does one whose address, amount or repeat changed", () => {
  assert.equal(only({ schedules: [schedule()] }).action, "ask");
  const s = approved(schedule(), ada);
  for (const x of [{ payees: [{ ...ada, address: "attacker" }] }, { schedules: [{ ...s, amount: usd(501) }] }, { schedules: [{ ...s, repeat: "weekly" as const }] }]) {
    const d = only(x);
    assert.equal(d.action, "ask");
    assert.match(d.reasons[0]!, /changed since you approved/);
  }
});

test("an owner's yes to one payment counts only for the terms it was given on", () => {
  const s = schedule();
  const answers = { "ada-pay:2027-01": { answer: "approve" as const, terms: terms(s, ada) } };
  assert.equal(only({ schedules: [s], answers }).action, "pay");
  assert.equal(only({ schedules: [s], answers, payees: [{ ...ada, address: "attacker" }] }).action, "ask");
});

test("skipped, rejected and cancelled payments are left alone", () => {
  const s = approved(schedule(), ada);
  assert.deepEqual(decideRound(round({ schedules: [{ ...s, skipped: ["ada-pay:2027-01"] }] })), []);
  assert.deepEqual(decideRound(round({ schedules: [{ ...s, cancelled: true }] })), []);
  assert.deepEqual(decideRound(round({ answers: { "ada-pay:2027-01": { answer: "reject", terms: "" } } })), []);
  const next = only({ schedules: [{ ...s, skipped: ["ada-pay:2027-01"] }], now: at("2027-02-15") });
  assert.equal(next.action, "pay");
});

test("pausing holds payments, even approved ones", () => {
  const s = approved(schedule(), ada);
  assert.equal(only({ schedules: [{ ...s, paused: true }] }).action, "wait");
  assert.equal(only({ policy: { ...round().policy, paused: true }, answers: { "ada-pay:2027-01": { answer: "approve", terms: terms(s, ada) } } }).action, "wait");
});

test("blocked and removed payees are refused, whatever was approved", () => {
  const answers = { "ada-pay:2027-01": { answer: "approve" as const, terms: terms(schedule(), ada) } };
  assert.equal(only({ answers, payees: [{ ...ada, blocked: true }] }).action, "refuse");
  assert.equal(only({ answers, payees: [north] }).action, "refuse");
});

test("one payment up to 7 days late is paid; older ones and backlogs go to the owner", () => {
  assert.equal(only({ now: at("2027-01-22") }).action, "pay");
  assert.match(only({ now: at("2027-01-23") }).reasons.join(), /8 days late/);
  const backlog = decideRound(round({ schedules: [approved(schedule({ repeat: "weekly" }), ada)], now: at("2027-01-22") }));
  assert.deepEqual(backlog.map((d) => d.action), ["ask", "ask"]);
});

test("a payment over the per-payment limit asks", () => {
  assert.equal(only({ schedules: [approved(schedule({ amount: usd(1000) }), ada)] }).action, "pay");
  assert.equal(only({ schedules: [approved(schedule({ amount: usd(1000.01) }), ada)] }).action, "ask");
});

test("the daily limit covers this round and the last 24 hours", () => {
  const five = Array.from({ length: 5 }, (_, i) => approved(schedule({ id: `s${i}` }), ada));
  assert.deepEqual(decideRound(round({ schedules: five })).map((d) => d.action), ["pay", "pay", "pay", "pay", "ask"]);
  const journal = settle([], "other", "2027-01-15", { amount: usd(1600), now: at("2027-01-15", "09:00") });
  assert.equal(only({ journal }).action, "ask");
});

test("short of money: never part-pays, and small bills do not eat what a critical one needs", () => {
  const rent = approved(schedule({ id: "rent", payeeId: "north", amount: usd(900), critical: true }), north);
  const small = approved(schedule({ id: "small", amount: usd(100) }), ada);
  const x = { schedules: [small, rent], spendable: { USDC: usd(500), USDT: 0n } };
  assert.deepEqual(decideRound(round(x)).map((d) => [d.ref, d.action]), [["rent:2027-01", "wait"], ["small:2027-01", "wait"]]);
  assert.deepEqual(decideRound(round({ ...x, spendable: { USDC: usd(950), USDT: 0n } })).map((d) => d.action), ["pay", "wait"]);
});

test("after three failures the owner is asked", () => {
  let journal: Journal = [];
  for (let i = 0; i < 2; i++) journal = settle(journal, "ada-pay:2027-01", "2027-01-15", { failed: true });
  assert.equal(only({ journal }).action, "pay");
  journal = settle(journal, "ada-pay:2027-01", "2027-01-15", { failed: true });
  assert.match(only({ journal }).reasons.join(), /failed 3 times/);
});

test("moving a schedule's dates after a payment does not pay twice in a row", () => {
  const journal = settle([], "ada-pay:2027-01-15", "2027-01-15");
  const moved = approved(schedule({ repeat: "weekly", start: "2027-01-17" }), ada);
  assert.match(only({ schedules: [moved], journal, now: at("2027-01-17") }).reasons.join(), /very close/);
});

test("the forecast names the day the money runs out and how much is missing", () => {
  const weekly = approved(schedule({ repeat: "weekly", amount: usd(300) }), ada);
  const f = forecast(round({ schedules: [weekly], spendable: { USDC: usd(700), USDT: 0n } }), "USDC");
  assert.equal(f.total, usd(900));
  assert.deepEqual(f.short, { on: "2027-01-29", missing: usd(200) });
  assert.equal(forecast(round({ schedules: [weekly] }), "USDC").short, undefined);
  assert.equal(forecast(round({ schedules: [{ ...weekly, paused: true }] }), "USDC").total, 0n);
});
