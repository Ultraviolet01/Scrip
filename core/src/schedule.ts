// When each payment falls due, and what the owner approved.

import { addDays, addMonths, isDay } from "./dates.ts";
import type { Day, Occurrence, Payee, Schedule } from "./types.ts";

function dueDate(s: Schedule, n: number): Day {
  const k = n - 1;
  switch (s.repeat) {
    case "once": return s.start;
    case "weekly": return addDays(s.start, 7 * k);
    case "biweekly": return addDays(s.start, 14 * k);
    case "monthly": return addMonths(s.start, k);
    case "yearly": return addMonths(s.start, 12 * k);
  }
}

/** Names one payment. No two payments share a reference, which is what "paid once" is checked on. */
function reference(s: Schedule, due: Day): string {
  switch (s.repeat) {
    case "once": return s.id;
    case "monthly": return `${s.id}:${due.slice(0, 7)}`;
    case "yearly": return `${s.id}:${due.slice(0, 4)}`;
    default: return `${s.id}:${due}`;
  }
}

/** Every payment date from the start up to and including `until`, oldest first. */
export function occurrences(s: Schedule, until: Day): Occurrence[] {
  const out: Occurrence[] = [];
  const count = s.repeat === "once" ? 1 : s.end && "after" in s.end ? s.end.after : Infinity;
  const last = s.end && "on" in s.end && s.end.on < until ? s.end.on : until;
  for (let n = 1; n <= count; n++) {
    const due = dueDate(s, n);
    if (due > last) break;
    out.push({ ref: reference(s, due), due, n });
  }
  return out;
}

/**
 * Everything an approval covers, as text. If the payee's address, the amount or
 * the timing changes afterwards, the text no longer matches and the approval is void.
 */
export function terms(s: Schedule, payee: Payee): string {
  const end = !s.end ? null : "on" in s.end ? ["on", s.end.on] : ["after", s.end.after];
  return JSON.stringify([s.id, payee.id, payee.address, s.amount.toString(), s.token, s.repeat, s.start, end]);
}

/** What is wrong with a schedule, in words for the owner. Empty when it is fine. */
export function problems(s: Schedule): string[] {
  const out: string[] = [];
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(s.id)) out.push("the id must be 1 to 40 lowercase letters, digits or dashes");
  if (s.amount <= 0n) out.push("the amount must be above zero");
  if (!isDay(s.start)) out.push("the first payment date is not a real date");
  if (s.end && "on" in s.end) {
    if (!isDay(s.end.on)) out.push("the end date is not a real date");
    else if (s.end.on < s.start) out.push("the end date is before the first payment");
  }
  if (s.end && "after" in s.end && !(Number.isInteger(s.end.after) && s.end.after >= 1)) out.push("the number of payments must be 1 or more");
  return out;
}
