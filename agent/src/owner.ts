// What the owner can do. Each is one change to the records.

import { addDays, occurrences, problems, refState, terms, toDay, warnings, type Payee, type Schedule } from "@scrip/core";
import { isPayAddress } from "@scrip/anoma";
import type { Settings, State } from "./state.ts";

const fail = (message: string): never => {
  throw new Error(message);
};
const payeeOf = (s: State, id: string): Payee => s.payees.find((p) => p.id === id) ?? fail(`no payee ${id}`);
const scheduleOf = (s: State, id: string): Schedule => s.schedules.find((x) => x.id === id) ?? fail(`no payment ${id}`);

export function savePayee(s: State, p: { id: string; name: string; address: string }): void {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(p.id)) fail("the id must be 1 to 40 lowercase letters, digits or dashes");
  if (!p.name.trim()) fail("the payee needs a name");
  if (!isPayAddress(p.address)) fail("that is not an AnomaPay Pay Address");
  const old = s.payees.find((x) => x.id === p.id);
  // A new address voids every approval for this payee: the approved terms contain it.
  if (old) Object.assign(old, { name: p.name.trim(), address: p.address });
  else s.payees.push({ id: p.id, name: p.name.trim(), address: p.address });
}

export function blockPayee(s: State, id: string, blocked: boolean): void {
  payeeOf(s, id).blocked = blocked;
}

/** Dates cannot be edited later: cancel and add a new payment instead, so no date is paid twice under a new reference. */
export function addSchedule(s: State, x: Omit<Schedule, "approvedTerms" | "paused" | "cancelled" | "skipped">): void {
  payeeOf(s, x.payeeId);
  const wrong = problems(x);
  if (wrong.length) fail(wrong.join("; "));
  if (s.schedules.some((o) => o.id === x.id)) fail(`${x.id} is taken, and ids are never reused`);
  s.schedules.push({ ...x });
}

/** What the owner is about to approve, and what to look at first. */
export function review(s: State, scheduleId: string): { schedule: Schedule; payee: Payee; terms: string; warnings: string[] } {
  const schedule = scheduleOf(s, scheduleId);
  const payee = payeeOf(s, schedule.payeeId);
  return { schedule, payee, terms: terms(schedule, payee), warnings: warnings({ ...s, schedule, payee }) };
}

/** `seen` is the terms the owner was shown, so a change made meanwhile is not approved unseen. */
export function approve(s: State, scheduleId: string, seen: string): void {
  const r = review(s, scheduleId);
  if (r.terms !== seen) fail("this payment changed since you looked at it");
  r.schedule.approvedTerms = seen;
}

/** Answers about one payment of a schedule. */
export function answer(s: State, ref: string, scheduleId: string, reply: "approve" | "reject", seen: string): void {
  if (review(s, scheduleId).terms !== seen) fail("this payment changed since you looked at it");
  if (!hasRef(s, scheduleId, ref)) fail(`${ref} is not a payment of ${scheduleId}`);
  if (refState(s.journal, ref) !== "open") fail(`${ref} is already ${refState(s.journal, ref)}`);
  s.answers[ref] = { answer: reply, terms: seen };
}

export function setAmount(s: State, scheduleId: string, amount: bigint): void {
  if (amount <= 0n) fail("the amount must be above zero");
  scheduleOf(s, scheduleId).amount = amount;
}

export function skip(s: State, scheduleId: string, ref: string): void {
  const x = scheduleOf(s, scheduleId);
  if (!hasRef(s, scheduleId, ref)) fail(`${ref} is not a payment of ${scheduleId}`);
  if (refState(s.journal, ref) !== "open") fail(`${ref} is already ${refState(s.journal, ref)}`);
  x.skipped = [...new Set([...(x.skipped ?? []), ref])];
}

export function pause(s: State, scheduleId: string | undefined, paused: boolean): void {
  if (scheduleId === undefined) s.policy.paused = paused;
  else scheduleOf(s, scheduleId).paused = paused;
}

export function cancel(s: State, scheduleId: string): void {
  scheduleOf(s, scheduleId).cancelled = true;
}

export function setLimits(s: State, x: { perPaymentCap?: bigint; dailyCap?: bigint } & Partial<Settings>): void {
  const { perPaymentCap, dailyCap, ...settings } = x;
  const next = { ...s.settings, ...settings };
  if ((perPaymentCap ?? 0n) < 0n || (dailyCap ?? 0n) < 0n || next.maxFee <= 0n || next.roundTo <= 0n) fail("limits cannot be negative, and the fee limit and rounding must be above zero");
  if (!Number.isInteger(next.leadDays) || next.leadDays < 0 || next.leadDays > 14) fail("money can be moved 0 to 14 days ahead");
  if (![next.sendFrom, next.sendTo].every(Number.isInteger) || next.sendFrom < 0 || next.sendTo > 24 || next.sendFrom >= next.sendTo) fail("the sending hours must be within a day, start before end");
  s.settings = next;
  s.policy = { ...s.policy, ...(perPaymentCap === undefined ? {} : { perPaymentCap }), ...(dailyCap === undefined ? {} : { dailyCap }) };
}

function hasRef(s: State, scheduleId: string, ref: string): boolean {
  const x = scheduleOf(s, scheduleId);
  const until = addDays(x.start > toDay(Date.now()) ? x.start : toDay(Date.now()), 750);
  return occurrences(x, until).some((o) => o.ref === ref);
}
