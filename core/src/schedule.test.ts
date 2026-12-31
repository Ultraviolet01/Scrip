import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths, daysBetween, isDay } from "./dates.ts";
import { ada, schedule } from "./fixtures.ts";
import { occurrences, problems, terms } from "./schedule.ts";
import type { Schedule } from "./types.ts";

const dues = (s: Partial<Schedule>, until: string) => occurrences(schedule(s), until).map((o) => o.due);

test("dates that do not exist are refused", () => {
  assert.equal(isDay("2027-02-28"), true);
  for (const d of ["2027-02-29", "2027-13-01", "2027-1-5", "", "tomorrow"]) assert.equal(isDay(d), false, d);
});

test("days are counted across a year end", () => {
  assert.equal(daysBetween("2026-12-31", "2027-01-02"), 2);
  assert.equal(daysBetween("2027-01-02", "2026-12-31"), -2);
});

test("a payment on the 31st uses the last day of short months, then returns to the 31st", () => {
  assert.deepEqual(dues({ start: "2027-01-31" }, "2027-05-31"), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
});

test("29 February falls on the 28th in other years and comes back in a leap year", () => {
  assert.deepEqual(dues({ start: "2028-02-29", repeat: "yearly" }, "2032-03-01"), ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  assert.equal(addMonths("2028-11-30", 3), "2029-02-28");
});

test("weekly and two-weekly payments keep their weekday", () => {
  assert.deepEqual(dues({ repeat: "weekly", start: "2026-12-25" }, "2027-01-10"), ["2026-12-25", "2027-01-01", "2027-01-08"]);
  assert.deepEqual(dues({ repeat: "biweekly", start: "2026-12-25" }, "2027-01-22"), ["2026-12-25", "2027-01-08", "2027-01-22"]);
});

test("nothing is due before the start, and a one-off is due once", () => {
  assert.deepEqual(dues({}, "2027-01-14"), []);
  assert.deepEqual(dues({ repeat: "once" }, "2030-01-01"), ["2027-01-15"]);
});

test("a schedule ends on its last date or after its number of payments", () => {
  assert.deepEqual(dues({ end: { on: "2027-03-15" } }, "2028-01-01"), ["2027-01-15", "2027-02-15", "2027-03-15"]);
  assert.deepEqual(dues({ end: { on: "2027-03-14" } }, "2028-01-01"), ["2027-01-15", "2027-02-15"]);
  assert.deepEqual(dues({ end: { after: 2 } }, "2028-01-01"), ["2027-01-15", "2027-02-15"]);
});

test("every payment has its own reference", () => {
  for (const repeat of ["weekly", "biweekly", "monthly", "yearly"] as const) {
    const refs = occurrences(schedule({ repeat, start: "2027-01-31" }), "2032-12-31").map((o) => o.ref);
    assert.equal(new Set(refs).size, refs.length, repeat);
    assert.ok(refs.length > 4);
  }
  assert.equal(occurrences(schedule(), "2027-01-15")[0]?.ref, "ada-pay:2027-01");
});

test("an approval covers address, amount, token and timing, and not the label", () => {
  const s = schedule();
  const before = terms(s, ada);
  assert.equal(terms({ ...s, label: "Pay", memo: "x", critical: true }, ada), before);
  for (const change of [{ amount: 1n }, { token: "USDT" }, { repeat: "weekly" }, { start: "2027-01-16" }, { end: { after: 3 } }] as Partial<Schedule>[]) {
    assert.notEqual(terms({ ...s, ...change }, ada), before, Object.keys(change)[0]);
  }
  assert.notEqual(terms(s, { ...ada, address: "someone-else" }), before);
});

test("broken schedules are explained", () => {
  assert.deepEqual(problems(schedule()), []);
  for (const bad of [{ id: "Has:Colon" }, { amount: 0n }, { start: "2027-02-30" }, { end: { on: "2027-01-01" } }, { end: { after: 0 } }, { end: { after: 1.5 } }] as Partial<Schedule>[]) {
    assert.equal(problems(schedule(bad)).length, 1, JSON.stringify(Object.keys(bad)));
  }
});
