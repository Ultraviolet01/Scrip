// What the owner should know before approving a schedule. Plain code only: no
// name, amount or address leaves the machine for these checks.

import { findPayAddresses } from "./address.ts";
import { paidTo, type Journal } from "./journal.ts";
import { foldLetters, printable, steersReviewer } from "./steer.ts";
import type { Payee, Policy, Schedule } from "./types.ts";

/** A name reduced to how it looks: "Northwlnd" and "Northwind" come out the same. */
const skeleton = (name: string) =>
  foldLetters(name)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/[1l]/g, "i")
    .replace(/0/g, "o")
    .replace(/5/g, "s")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w");

/** Edits between two strings, counting a swap of neighbours as one. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, d[i - 2]![j - 2]! + 1);
      d[i]![j] = best;
    }
  }
  return d[a.length]![b.length]!;
}

/** Whether two payee names could be mistaken for each other. */
export function looksLike(a: string, b: string): boolean {
  const [x, y] = [skeleton(a), skeleton(b)].sort((p, q) => p.length - q.length) as [string, string];
  if (!x) return false;
  if (x === y) return true;
  if (x.length >= 5 && y.startsWith(x)) return true; // "Northwind" and "Northwind Billing"
  if (x.length < 6 || y.length > 100) return false;
  return distance(x, y) <= (x.length >= 12 ? 2 : 1);
}

export interface WarningInput {
  schedule: Schedule;
  payee: Payee;
  payees: Payee[];
  schedules: Schedule[];
  journal: Journal;
  policy: Policy;
}

/** One thing looked at, in words that are true when it found nothing. */
export interface Check {
  name: string;
  problems: string[];
  /** A problem here is a common sign of fraud, not just something to know. */
  serious: boolean;
}

export function checks({ schedule, payee, payees, schedules, journal, policy }: WarningInput): Check[] {
  const out: Check[] = [];
  const check = (name: string, serious: boolean, ...problems: (string | false)[]) => void out.push({ name, problems: problems.filter((p) => p !== false), serious });
  const history = paidTo(journal, payee.id);
  const last = history.at(-1);
  const moved = last !== undefined && last.address !== payee.address;
  check("Paid before at this address", moved,
    !last && "first payment to this payee",
    moved && "this payee's address changed since the last payment; confirm it with them another way");

  check("No other payee with this address or a similar name", true,
    ...payees.filter((o) => o.id !== payee.id).map((o) =>
      o.address === payee.address ? `same address as ${printable(o.name)}` : looksLike(payee.name, o.name) && `name looks like ${printable(o.name)}, but the address is different`));

  const shown = findPayAddresses(schedule.memo ?? "");
  if (shown.length) check("The invoice shows the Pay Address you saved", true, shown.some((a) => a !== payee.address) && "the invoice asks for a different Pay Address than the one you saved");

  const words = schedule.memo ? "the invoice text" : "the name or description";
  check(schedule.memo ? "The invoice text only describes the bill" : "The name and description are ordinary", true, steersReviewer(`${payee.name}. ${schedule.label}. ${schedule.memo ?? ""}`) && `${words} tries to influence whoever checks it`);

  const recent = history.filter((i) => i.scheduleId !== schedule.id).slice(-3);
  if (recent.length === 3) {
    check("In line with this payee's last 3 payments", false, schedule.amount * 300n > recent.reduce((s, i) => s + i.amount, 0n) * 125n && "more than 25% above this payee's last 3 payments");
  }

  check("Not a duplicate of another payment", false,
    schedules.some((s) => s.id !== schedule.id && !s.cancelled && s.payeeId === payee.id && s.amount === schedule.amount && s.token === schedule.token) && "same payee and amount as another payment on your list; it may be a duplicate");
  check("Inside your per-payment limit", false, schedule.amount > policy.perPaymentCap && (schedule.repeat === "once" ? "over your per-payment limit" : "over your per-payment limit, so each payment will ask you"));
  return out;
}

export const warnings = (x: WarningInput): string[] => checks(x).flatMap((c) => c.problems);
