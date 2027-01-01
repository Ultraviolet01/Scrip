import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, type State } from "@scrip/agent/records";
import { act, money } from "../src/model/act.ts";
import { Demo, madeUpAddress } from "../src/model/demo.ts";
import { view, type Approval } from "../src/model/view.ts";
import { toCsv } from "../src/export.ts";

const NOW = Date.parse("2027-01-04T12:00:00Z");
const ana = { name: "Ana Silva", address: madeUpAddress("ana") };
const bill = { do: "add", payee: ana, label: "January", amount: "250", token: "USDC", repeat: "once", start: "2027-01-08" };
const isTrap = (a: Approval) => a.checks.some((c) => c.serious && c.problems.length > 0);
const fresh = (): State => emptyState();
const where = { pay: "p", wallet: "w" };

test("adding someone with a bill makes one payment that waits for approval", () => {
  const s = fresh();
  const id = act(s, bill, NOW)!;
  const v = view(s, NOW, where);
  assert.deepEqual(v.approvals.map((a) => [a.scheduleId, a.amount]), [[id, 250n * 10n ** 18n]]);
  assert.equal(v.payees[0]!.name, "Ana Silva");
  act(s, { do: "approve", id, terms: v.approvals[0]!.terms }, NOW);
  assert.equal(view(s, NOW, where).approvals.length, 0);
});

test("a yes to something that has changed since is refused", () => {
  const s = fresh();
  const id = act(s, bill, NOW)!;
  const { terms } = view(s, NOW, where).approvals[0]!;
  act(s, { do: "amount", id, amount: "9000" }, NOW);
  assert.throws(() => act(s, { do: "approve", id, terms }, NOW));
  assert.equal(view(s, NOW, where).approvals.length, 1);
});

test("the company's name is the owner's to set, and empty takes it away", () => {
  const s = fresh();
  assert.equal(view(s, NOW, where).company, undefined);
  act(s, { do: "company", name: "  Kora\u202e Supply\nGroup " }, NOW);
  assert.equal(view(s, NOW, where).company, "Kora Supply Group");
  act(s, { do: "company", name: "Kora Supply Group" }, NOW);
  for (const name of ["x".repeat(41), undefined, 5]) assert.throws(() => act(s, { do: "company", name }, NOW), /company name/);
  act(s, { do: "company", name: " " }, NOW);
  assert.equal(view(s, NOW, where).company, undefined);
  assert.deepEqual(s.log!.map((l) => l.text), ["Company name changed to Kora Supply Group", "Company name removed"]);
});

test("two people with the same name get different ids", () => {
  const s = fresh();
  act(s, { do: "payee", ...ana }, NOW);
  act(s, { do: "payee", name: "Ana  Silva", address: madeUpAddress("other") }, NOW);
  assert.equal(new Set(s.payees.map((p) => p.id)).size, 2);
});

test("before the first look at the balances, nothing is said about running out", () => {
  const s = fresh();
  act(s, bill, NOW);
  const v = view(s, NOW, where);
  assert.equal(v.known, false);
  assert.equal(v.short, undefined);
});

test("amounts are read exactly or refused", () => {
  assert.equal(money("1,250.50"), 125050n * 10n ** 16n);
  assert.equal(money(" 0.000001 "), 10n ** 12n);
  for (const bad of ["", "-5", "1e3", "1,25", "1.250,50", "0x10", "1.0000001", "٣", 5, null, undefined]) assert.throws(() => money(bad), /./, String(bad));
});

test("bad requests are refused", () => {
  const bad: unknown[] = [
    null, "add", {}, { do: "constructor" },
    { ...bill, token: "BNB" }, { ...bill, repeat: "daily" }, { ...bill, start: "2027-01-03" }, { ...bill, start: "2027-02-30" }, { ...bill, label: " " },
    { ...bill, amount: "0" }, { ...bill, payee: "nobody" }, { ...bill, payee: { name: "X", address: "0x0000000000000000000000000000000000000001" } },
    { ...bill, repeat: "weekly", end: { after: 1.5 } }, { ...bill, memo: "x".repeat(30_001) },
    { do: "payee", id: "nobody", ...ana }, { do: "pause", paused: "yes" }, { do: "block", id: "nobody", blocked: true }, { do: "approve", id: "nobody", terms: "" },
    { do: "limits", perPayment: "10", perDay: "20", maxFee: "1", roundTo: "50", leadDays: 3, sendFrom: 9, sendTo: 40 },
  ];
  for (const request of bad) assert.throws(() => act(fresh(), request, NOW), /./, JSON.stringify(request));
});

test("the demo starts with a past, a trap and a shortfall, at any time of day", () => {
  for (let hour = 0; hour < 24; hour += 3) {
    const v = new Demo(Date.parse("2027-01-10T00:30:00Z") + hour * 3_600_000).view();
    assert.equal(v.approvals.length, 2, `hour ${hour}`);
    assert.ok(v.approvals.some(isTrap), "the trap is marked");
    assert.ok(v.short, "money runs short");
    assert.ok(v.history.filter((r) => r.kind === "auto").length > 10);
  }
});

test("in the demo an approved bill is paid on its day, once, and a refused one never", () => {
  const demo = new Demo(NOW);
  const trap = demo.view().approvals.find(isTrap)!, freight = demo.view().approvals.find((a) => !isTrap(a))!;
  demo.act({ do: "cancel", id: trap.scheduleId });
  demo.act({ do: "approve", id: freight.scheduleId, terms: freight.terms });
  for (let i = 0; i < 6; i++) demo.nextDay();
  const paid = demo.view().history.filter((r) => r.kind === "auto" || r.kind === "approved").map((r) => r.what);
  assert.equal(paid.filter((w) => w.includes("Atlas")).length, 1);
  assert.equal(paid.filter((w) => w.includes("Northwlnd")).length, 0);
});

test("names cannot become formulas in the exported file", () => {
  const csv = toCsv([{ at: NOW, what: '=HYPERLINK("http://x")', detail: "+1", kind: "auto", amount: 15n * 10n ** 17n, token: "USDC" } as never]);
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/x""\)","'\+1","1\.5"/);
});
