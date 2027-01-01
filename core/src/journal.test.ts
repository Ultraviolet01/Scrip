import assert from "node:assert/strict";
import { test } from "node:test";
import { at, usd } from "./fixtures.ts";
import { failures, markDead, markFailed, markSent, markSettled, notesToReuse, prepare, refState, spentAlone, unresolved, type Item, type Journal } from "./journal.ts";

const item = (ref: string, x: Partial<Item> = {}): Item => ({
  ref, scheduleId: ref.split(":")[0]!, payeeId: "ada", address: "a", amount: usd(10), token: "USDC", due: "2027-01-15", ownerApproved: false, ...x,
});
const now = at("2027-01-15");
const send = (j: Journal, id: string, refs: string[], notes: string[], when = now) => markSent(prepare(j, { id, items: refs.map((r) => item(r)), notes, now: when }), id);

test("a payment moves from open to in flight to settled, and is then closed for good", () => {
  let j: Journal = [];
  assert.equal(refState(j, "x"), "open");
  j = send(j, "t1", ["x"], ["n1"]);
  assert.equal(refState(j, "x"), "in-flight");
  assert.throws(() => send(j, "t2", ["x"], ["n2"]), /already in-flight/);
  j = markSettled(j, "t1", "0xabc");
  assert.equal(refState(j, "x"), "settled");
  assert.throws(() => send(j, "t2", ["x"], ["n2"]), /already settled/);
});

test("after a failure, a retry with fresh notes is refused and one sharing a note is allowed", () => {
  const j = markFailed(send([], "t1", ["x"], ["n1", "n2"]), "t1", "timeout");
  assert.deepEqual(notesToReuse(j, ["x"]), [["n1", "n2"]]);
  assert.throws(() => send(j, "t2", ["x"], ["n3"]), /could still land/);
  assert.equal(refState(send(j, "t2", ["x"], ["n2", "n3"]), "x"), "in-flight");
});

test("a retry must clash with every earlier attempt, not just the last one", () => {
  let j = markFailed(send([], "t1", ["x"], ["n1", "n2"]), "t1", "timeout");
  j = markFailed(send(j, "t2", ["x"], ["n2", "n3"]), "t2", "timeout");
  assert.throws(() => send(j, "t3", ["x"], ["n3"]), /could still land/);
  assert.equal(failures(j, "x"), 2);
  send(j, "t3", ["x"], ["n2"]);
});

test("once another payment has spent the note, the failed attempt is dead and any note will do", () => {
  let j = markFailed(send([], "t1", ["x"], ["n1"]), "t1", "timeout");
  j = markSettled(send(j, "t2", ["y"], ["n1"]), "t2", "0x2");
  assert.deepEqual(notesToReuse(j, ["x"]), []);
  send(j, "t3", ["x"], ["n9"]);
});

test("an attempt that looked failed but landed closes the payment and kills its retry", () => {
  let j = markFailed(send([], "t1", ["x"], ["n1"]), "t1", "timeout");
  j = send(j, "t2", ["x"], ["n1"]);
  j = markSettled(j, "t1", "0x1");
  assert.equal(refState(j, "x"), "settled");
  assert.equal(j.find((t) => t.id === "t2")?.status, "failed");
  assert.throws(() => markSettled(j, "t2", "0x2"), /both cannot have landed/);
});

test("an attempt whose note went elsewhere is dead, so any note will do for the retry", () => {
  let j = markFailed(send([], "t1", ["x"], ["n1"]), "t1", "timeout");
  assert.deepEqual(unresolved(j).map((t) => t.id), ["t1"]);
  j = markDead(j, "t1", "note spent elsewhere");
  assert.deepEqual(unresolved(j), []);
  send(j, "t2", ["x"], ["n9"]);
  assert.throws(() => markDead(markSettled(send(j, "t2", ["x"], ["n9"]), "t2", "0x"), "t2", "no"), /is settled/);
});

test("one note cannot be promised to two payments", () => {
  assert.throws(() => send(send([], "t1", ["x"], ["n1"]), "t2", ["y"], ["n1"]), /already used/);
});

test("malformed transfers are refused", () => {
  const p = (refs: Item[], notes: string[]) => () => prepare([], { id: "t", items: refs, notes, now });
  assert.throws(p([], ["n"]), /at least one payment/);
  assert.throws(p([item("x")], []), /at least one note/);
  assert.throws(p([item("x"), item("x")], ["n"]), /payment is in this transfer twice/);
  assert.throws(p([item("x")], ["n", "n"]), /note is in this transfer twice/);
  assert.throws(p([item("x"), item("y", { token: "USDT" })], ["n"]), /one token/);
});

test("the agent's own spending covers a rolling 24 hours, without failures or owner approvals", () => {
  let j = send([], "old", ["a"], ["n1"], now - 25 * 3_600_000);
  j = send(j, "recent", ["b"], ["n2"], now - 23 * 3_600_000);
  j = markFailed(send(j, "bad", ["c"], ["n3"]), "bad", "x");
  j = prepare(j, { id: "mine", items: [item("d", { ownerApproved: true })], notes: ["n4"], now });
  assert.equal(spentAlone(j, now), usd(10));
});

// A network that loses answers, reports failure for payments that landed, and
// lands payments long after they were given up on. The only thing it does
// reliably is what the contract does: refuse a note that was already spent.
function simulate(seed: number) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  const spent = new Set<string>();
  const landed = new Map<string, string>(); // transfer -> tx
  const paid = new Map<string, number>();
  let j: Journal = [];
  const refs = ["a", "b", "c", "d"];
  let notes = Array.from({ length: 6 }, (_, i) => `n${i}`);
  let ids = 0;

  const land = (id: string) => {
    const t = j.find((x) => x.id === id)!;
    if (landed.has(id) || t.notes.some((n) => spent.has(n))) return false;
    for (const n of t.notes) spent.add(n);
    for (const i of t.items) paid.set(i.ref, (paid.get(i.ref) ?? 0) + 1);
    landed.set(id, `0x${id}`);
    notes.push(`change-${id}`);
    return true;
  };

  let blocked = 0;
  for (let step = 0; step < 120; step++) {
    const r = random();
    if (r < 0.45) {
      const open = refs.filter((x) => refState(j, x) === "open" && random() < 0.6);
      const pick = notes.filter(() => random() < 0.4);
      if (!open.length || !pick.length) continue;
      const id = `t${ids++}`;
      try { j = markSent(prepare(j, { id, items: open.map((x) => item(x)), notes: pick, now }), id); } catch { blocked++; }
    } else if (r < 0.7) {
      const live = j.filter((t) => t.status !== "settled" && !landed.has(t.id)); // failed ones too
      if (live.length) land(live[Math.floor(random() * live.length)]!.id);
    } else if (r < 0.9) {
      const waiting = j.filter((t) => t.status === "sent");
      if (waiting.length) j = markFailed(j, waiting[Math.floor(random() * waiting.length)]!.id, "timeout");
    } else {
      for (const [id, tx] of landed) {
        if (j.find((t) => t.id === id)!.status !== "settled") j = markSettled(j, id, tx);
      }
      notes = notes.filter((n) => !spent.has(n));
    }
  }
  return { paid, blocked };
}

test("no payment is ever made twice on an unreliable network (2,000 runs)", () => {
  let payments = 0;
  let blocked = 0;
  for (let seed = 1; seed <= 2000; seed++) {
    const run = simulate(seed);
    blocked += run.blocked;
    for (const [ref, times] of run.paid) {
      payments++;
      assert.equal(times, 1, `seed ${seed}: ${ref} was paid ${times} times`);
    }
  }
  assert.ok(payments > 4000, `only ${payments} payments landed`);
  assert.ok(blocked > 1000, `the guard only stepped in ${blocked} times`);
});
