// What the owner can do. Each is one change to the records, and leaves a line in the log.

import { addDays, checks, isPayAddress, occurrences, clean, problems, refState, terms, toDay, type Check, type Payee, type Schedule } from "@scrip/core";
import { formatUnits } from "viem";
import type { Settings, State } from "./records.ts";

const MAX_LOG = 500;

const fail = (message: string): never => {
  throw new Error(message);
};
const payeeOf = (s: State, id: string): Payee => s.payees.find((p) => p.id === id) ?? fail(`no payee ${id}`);
const scheduleOf = (s: State, id: string): Schedule => s.schedules.find((x) => x.id === id) ?? fail(`no payment ${id}`);
const money = (n: bigint) => formatUnits(n, 18);
const title = (s: State, x: Schedule) => `${payeeOf(s, x.payeeId).name}, ${x.label}`;
/** Adds a line to the list of changes. */
export const note = (s: State, at: number, text: string) => void (s.log = [...(s.log ?? []), { at, text }].slice(-MAX_LOG));

export function savePayee(s: State, p: { id: string; name: string; address: string }, now = Date.now()): void {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(p.id)) fail("the id must be 1 to 40 lowercase letters, digits or dashes");
  const name = p.name.trim();
  if (!name) fail("the payee needs a name");
  if (!isPayAddress(p.address)) fail("that is not an AnomaPay Pay Address");
  const old = s.payees.find((x) => x.id === p.id);
  note(s, now, !old ? `Added ${name}` : old.address !== p.address ? `Changed the Pay Address of ${name}` : `Renamed ${old.name} to ${name}`);
  // A new address voids every approval for this payee: the approved terms contain it.
  if (old) Object.assign(old, { name, address: p.address });
  else s.payees.push({ id: p.id, name, address: p.address });
}

export function blockPayee(s: State, id: string, blocked: boolean, now = Date.now()): void {
  const payee = payeeOf(s, id);
  payee.blocked = blocked;
  note(s, now, `${blocked ? "Blocked" : "Unblocked"} ${payee.name}`);
}

/** Dates cannot be edited later: cancel and add a new payment instead, so no date is paid twice under a new reference. */
export function addSchedule(s: State, x: Omit<Schedule, "approvedTerms" | "paused" | "cancelled" | "skipped">, now = Date.now()): void {
  payeeOf(s, x.payeeId);
  const wrong = problems(x);
  if (wrong.length) fail(wrong.join("; "));
  if (s.schedules.some((o) => o.id === x.id)) fail(`${x.id} is taken, and ids are never reused`);
  s.schedules.push({ ...x });
  note(s, now, `Added a payment: ${title(s, x)}, ${money(x.amount)} ${x.token}`);
}

/** What the owner is about to approve, and what to look at first. */
export function review(s: State, scheduleId: string): { schedule: Schedule; payee: Payee; terms: string; checks: Check[]; warnings: string[] } {
  const schedule = scheduleOf(s, scheduleId);
  const payee = payeeOf(s, schedule.payeeId);
  const looked = checks({ ...s, schedule, payee });
  return { schedule, payee, terms: terms(schedule, payee), checks: looked, warnings: looked.flatMap((c) => c.problems) };
}

/** `seen` is the terms the owner was shown, so a change made meanwhile is not approved unseen. */
export function approve(s: State, scheduleId: string, seen: string, now = Date.now()): void {
  const { schedule, terms } = review(s, scheduleId);
  if (terms !== seen) fail("this payment changed since you looked at it");
  if (schedule.cancelled) fail("this payment was cancelled");
  schedule.approvedTerms = seen;
  // A single payment over the limits would only ask the same question again on its day.
  const over = schedule.amount > s.policy.perPaymentCap || schedule.amount > s.policy.dailyCap;
  if (schedule.repeat === "once" && over && refState(s.journal, schedule.id) === "open") s.answers[schedule.id] = { answer: "approve", terms: seen, at: now };
  note(s, now, `Approved ${title(s, schedule)}, ${money(schedule.amount)} ${schedule.token}`);
}

/** Answers about one payment of a schedule. */
export function answer(s: State, ref: string, scheduleId: string, reply: "approve" | "reject", seen: string, now = Date.now()): void {
  const { schedule, terms } = review(s, scheduleId);
  if (terms !== seen) fail("this payment changed since you looked at it");
  mustBeOpen(s, scheduleId, ref, now);
  s.answers[ref] = { answer: reply, terms: seen, at: now };
  note(s, now, `${reply === "approve" ? "Approved" : "Turned down"} one payment: ${title(s, schedule)}, ${money(schedule.amount)} ${schedule.token}`);
}

export function setAmount(s: State, scheduleId: string, amount: bigint, now = Date.now()): void {
  if (amount <= 0n) fail("the amount must be above zero");
  const x = scheduleOf(s, scheduleId);
  note(s, now, `Changed ${title(s, x)} from ${money(x.amount)} to ${money(amount)} ${x.token}`);
  x.amount = amount;
}

export function skip(s: State, scheduleId: string, ref: string, now = Date.now()): void {
  const x = scheduleOf(s, scheduleId);
  mustBeOpen(s, scheduleId, ref, now);
  x.skipped = [...new Set([...(x.skipped ?? []), ref])];
  note(s, now, `Skipped one payment: ${title(s, x)}`);
}

export function pause(s: State, scheduleId: string | undefined, paused: boolean, now = Date.now()): void {
  const what = paused ? "Paused" : "Resumed";
  if (scheduleId === undefined) {
    s.policy.paused = paused;
    if (!paused) delete s.outdated;
    note(s, now, `${what} all payments`);
  } else {
    const x = scheduleOf(s, scheduleId);
    x.paused = paused;
    note(s, now, `${what} ${title(s, x)}`);
  }
}

/** For the agent, not the owner: payments were made that these records do not know. */
export function markOutdated(s: State, unknown: string[], now: number): void {
  s.before = [...(s.before ?? []), ...unknown];
  s.outdated = true;
  s.policy.paused = true;
  note(s, now, "Scrip paused all payments, because its records are older than payments already made");
}

export function cancel(s: State, scheduleId: string, now = Date.now()): void {
  const x = scheduleOf(s, scheduleId);
  x.cancelled = true;
  note(s, now, `Cancelled ${title(s, x)}`);
}

export function setLimits(s: State, x: { perPaymentCap?: bigint; dailyCap?: bigint } & Partial<Settings>, now = Date.now()): void {
  const { perPaymentCap = s.policy.perPaymentCap, dailyCap = s.policy.dailyCap, ...settings } = x;
  const next = { ...s.settings, ...settings };
  if (perPaymentCap < 0n || dailyCap < 0n || next.maxFee <= 0n || next.roundTo <= 0n) fail("limits cannot be negative, and the fee limit and rounding must be above zero");
  if (!Number.isInteger(next.leadDays) || next.leadDays < 0 || next.leadDays > 14) fail("money can be moved 0 to 14 days ahead");
  if (![next.sendFrom, next.sendTo].every(Number.isInteger) || next.sendFrom < 0 || next.sendTo > 24 || next.sendFrom >= next.sendTo) fail("the sending hours must be within a day, start before end");
  const changes = (
    [
      ["Limit for one payment", money(s.policy.perPaymentCap), money(perPaymentCap)],
      ["Limit for 24 hours", money(s.policy.dailyCap), money(dailyCap)],
      ["Highest fee", money(s.settings.maxFee), money(next.maxFee)],
      ["Rounding", money(s.settings.roundTo), money(next.roundTo)],
      ["Days ahead", s.settings.leadDays, next.leadDays],
      ["Sending hours", `${s.settings.sendFrom} to ${s.settings.sendTo}`, `${next.sendFrom} to ${next.sendTo}`],
    ] as const
  ).filter(([, from, to]) => from !== to);
  s.settings = next;
  s.policy = { ...s.policy, perPaymentCap, dailyCap };
  for (const [what, from, to] of changes) note(s, now, `${what}: ${from} changed to ${to}`);
}

/** An empty name takes it away. */
export function setCompany(s: State, name: string, now = Date.now()): void {
  const next = clean(name).trim();
  if (next.length > 40) fail("the company name can have up to 40 characters");
  if (next === (s.company ?? "")) return;
  if (next) s.company = next;
  else delete s.company;
  note(s, now, next ? `Company name changed to ${next}` : "Company name removed");
}

/** Turns alerts on, or off when there is nothing given. */
export function setAlerts(s: State, to: { token: string; chat: number; bot: string } | undefined, now = Date.now()): void {
  if (!to && !s.alerts) return;
  if (to) s.alerts = { ...to, sent: {} };
  else delete s.alerts;
  note(s, now, to ? `Turned on alerts through @${to.bot}` : "Turned off alerts");
}

function mustBeOpen(s: State, scheduleId: string, ref: string, now: number): void {
  const x = scheduleOf(s, scheduleId);
  const today = toDay(now);
  if (!occurrences(x, addDays(x.start > today ? x.start : today, 750)).some((o) => o.ref === ref)) fail(`${ref} is not a payment of ${scheduleId}`);
  if (refState(s.journal, ref) !== "open") fail(`${ref} is already ${refState(s.journal, ref)}`);
}
