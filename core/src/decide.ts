// What the agent does with every payment that is due. No network access.

import { daysBetween, toDay } from "./dates.ts";
import { failures, refState, spentAlone, type Journal } from "./journal.ts";
import { occurrences, problems, terms } from "./schedule.ts";
import type { Day, Occurrence, OwnerAnswer, Payee, Policy, Repeat, Schedule, Token } from "./types.ts";
import { warnings } from "./warnings.ts";

/** One missed payment up to this many days late is still paid without asking. */
export const MAX_LATE_DAYS = 7;
/** After this many failed attempts the owner is asked. */
export const MAX_FAILURES = 3;
/** Two payments of one schedule closer than this are suspicious: about half its usual gap. */
const MIN_GAP: Record<Repeat, number> = { once: 0, weekly: 4, biweekly: 7, monthly: 14, yearly: 180 };

export interface RoundInput {
  now: number;
  policy: Policy;
  payees: Payee[];
  schedules: Schedule[];
  journal: Journal;
  /** The owner's answers about single payments, by reference. */
  answers: Record<string, OwnerAnswer>;
  /** Private money free to spend now, after fees and without notes already in flight. */
  spendable: Record<Token, bigint>;
}

export interface Decision {
  ref: string;
  scheduleId: string;
  payeeId: string;
  /** Where to pay: the address the decision was made on. Empty if the payee is gone. */
  address: string;
  amount: bigint;
  token: Token;
  due: Day;
  /** pay: send it. ask: the owner decides. refuse: never. wait: look again next round. */
  action: "pay" | "ask" | "refuse" | "wait";
  reasons: string[];
  ownerApproved: boolean;
}

/** Payments of a schedule up to `until` that nobody has paid, skipped or turned down. */
export function openOccurrences(s: Schedule, until: Day, x: Pick<RoundInput, "journal" | "answers">): Occurrence[] {
  if (s.cancelled || problems(s).length) return [];
  return occurrences(s, until).filter((o) => refState(x.journal, o.ref) === "open" && !s.skipped?.includes(o.ref) && x.answers[o.ref]?.answer !== "reject");
}

export function decideRound(x: RoundInput): Decision[] {
  const today = toDay(x.now);
  const out: (Decision & { critical: boolean })[] = [];

  for (const s of x.schedules) {
    const open = openOccurrences(s, today, x);
    if (!open.length) continue;
    const payee = x.payees.find((p) => p.id === s.payeeId);
    const current = payee && terms(s, payee);
    const newSchedule = payee && s.approvedTerms !== current
      ? [s.approvedTerms ? "changed since you approved it" : "not approved yet", ...warnings({ ...x, schedule: s, payee })]
      : [];

    for (const o of open) {
      const answer = x.answers[o.ref];
      const ownerApproved = answer?.answer === "approve" && answer.terms === current;
      const d = { ref: o.ref, scheduleId: s.id, payeeId: s.payeeId, address: payee?.address ?? "", amount: s.amount, token: s.token, due: o.due, ownerApproved, critical: Boolean(s.critical) };
      const add = (action: Decision["action"], reasons: string[]) => out.push({ ...d, action, reasons });

      if (!payee) { add("refuse", ["the payee was removed"]); continue; }
      if (payee.blocked) { add("refuse", ["the payee is blocked"]); continue; }
      if (x.policy.paused) { add("wait", ["all payments are paused"]); continue; }
      if (s.paused) { add("wait", ["this payment is paused"]); continue; }
      if (ownerApproved) { add("pay", ["you approved this payment"]); continue; }

      const ask = [...newSchedule];
      if (open.length > 1) ask.push(`${open.length} payments were missed`);
      const late = daysBetween(o.due, today);
      if (late > MAX_LATE_DAYS) ask.push(`${late} days late`);
      if (s.amount > x.policy.perPaymentCap) ask.push("over your per-payment limit");
      if (tooSoon(s, o.due, x.journal)) ask.push("very close to another payment of the same schedule");
      const failed = failures(x.journal, o.ref);
      if (failed >= MAX_FAILURES) ask.push(`failed ${failed} times`);
      add(ask.length ? "ask" : "pay", ask.length ? ask : ["approved schedule, inside your limits"]);
    }
  }

  out.sort((a, b) => Number(b.critical) - Number(a.critical) || a.due.localeCompare(b.due) || a.ref.localeCompare(b.ref));
  return limit(out, x).map(({ critical: _, ...d }) => d);
}

/** Applies the daily cap and the money available, most important payment first. */
function limit(decisions: (Decision & { critical: boolean })[], x: RoundInput) {
  let alone = spentAlone(x.journal, x.now);
  const left = { ...x.spendable };
  const criticalShort = new Set<Token>();
  return decisions.map((d) => {
    if (d.action !== "pay") return d;
    if (!d.ownerApproved && alone + d.amount > x.policy.dailyCap) return { ...d, action: "ask" as const, reasons: ["over what the agent may pay on its own in 24 hours"] };
    if (left[d.token] < d.amount) {
      if (d.critical) criticalShort.add(d.token);
      return { ...d, action: "wait" as const, reasons: [`not enough private ${d.token}`] };
    }
    // Small bills must not eat the money a critical one is waiting for.
    if (!d.critical && criticalShort.has(d.token)) return { ...d, action: "wait" as const, reasons: ["a critical payment comes first"] };
    left[d.token] -= d.amount;
    if (!d.ownerApproved) alone += d.amount;
    return d;
  });
}

/** Whether this schedule already paid, or is paying, a date suspiciously near this one: a sign its dates were edited. */
function tooSoon(s: Schedule, due: Day, journal: Journal): boolean {
  return journal.some((t) => t.status !== "failed" && t.items.some((i) => i.scheduleId === s.id && Math.abs(daysBetween(i.due, due)) < MIN_GAP[s.repeat]));
}
