// What the owner should hear about without opening the dashboard. No disk or network access.
//
// A message passes through someone else's service, which can read it. So none of these says who
// is paid, how much, for what or on which day: only that Scrip needs its owner, and roughly why.

import { addDays, daysBetween, decideRound, failures, MAX_FAILURES, openOccurrences, occurrences, refState, terms, toDay } from "@scrip/core";
import { CONCERNS, type State } from "./records.ts";

const HOUR_MS = 3_600_000;
/** The balances can be out of reach for a moment without it meaning anything. */
const BLIND_MS = HOUR_MS;
/** A running agent writes a report every few minutes, and a slow round takes longer. */
const STOPPED_MS = HOUR_MS / 2;
const SOON_DAYS = 3;
/** Each open problem is repeated once a day until it is solved. */
const REPEAT_MS = 24 * HOUR_MS;

export interface Alert {
  /** The same problem keeps the same key, so it is not told again every round. */
  key: string;
  kind: "approval" | "failing" | "late" | "money" | "allowance" | "gas" | "blind" | "stopped" | "outdated";
  /** Not repeated the next day. */
  once?: boolean;
  /** For money: it runs out within days, not weeks. */
  soon?: boolean;
}

/** Everything that needs the owner now. Approvals count from the day before they are due. */
export function openAlerts(s: State, now: number): Alert[] {
  const r = s.report;
  if (s.outdated) return [{ key: "outdated", kind: "outdated" }];
  // A preview pays nothing, so nothing can be late or fail. And whoever pressed pause knows.
  if (!r?.live || s.policy.paused) return [];
  const today = toDay(now), tomorrow = addDays(today, 1);
  const out = new Map<string, Alert>();
  const add = (kind: Alert["kind"], id?: string, more: Partial<Alert> = {}) => {
    const key = id ? `${kind}:${id}` : kind;
    out.set(key, { key, kind, ...more });
  };

  // Money is looked at below. Here only the owner's rules count.
  const plenty = 10n ** 40n;
  const asks = new Set(decideRound({ ...s, now, spendable: { USDC: plenty, USDT: plenty } }).filter((d) => d.action === "ask").map((d) => d.ref));
  for (const x of s.schedules) {
    const payee = s.payees.find((p) => p.id === x.payeeId);
    if (!payee || payee.blocked || x.paused || x.cancelled) continue;
    const current = terms(x, payee);
    for (const o of openOccurrences(x, tomorrow, s)) {
      const yes = s.answers[o.ref]?.answer === "approve" && s.answers[o.ref]!.terms === current;
      const willAsk = o.due > today && !yes && (x.approvedTerms !== current || x.amount > s.policy.perPaymentCap || x.amount > s.policy.dailyCap);
      if (failures(s.journal, o.ref) >= MAX_FAILURES) add("failing", o.ref);
      else if (asks.has(o.ref) || willAsk) add("approval", o.ref);
      else if (daysBetween(o.due, today) > 0) add("late", o.ref);
    }
    for (const o of occurrences(x, addDays(today, -1))) if (refState(s.journal, o.ref) === "in-flight") add("late", o.ref);
  }

  const runsOut = r.short.map((x) => x.on).sort()[0];
  if (runsOut && daysBetween(today, runsOut) <= SOON_DAYS) add("money", "soon", { soon: true });
  else if (runsOut) add("money");
  for (const kind of ["allowance", "gas"] as const) if (r.concerns.some((c) => c.startsWith(CONCERNS[kind]))) add(kind);
  if (r.blindSince !== undefined && r.at - r.blindSince >= BLIND_MS) add("blind");
  return [...out.values()];
}

/** The agent cannot say that it stopped, so the dashboard's server does. */
export function stoppedAlert(s: State, now: number): Alert | undefined {
  const r = s.report;
  return r?.live && !s.policy.paused && now - r.at > STOPPED_MS ? { key: `stopped:${r.at}`, kind: "stopped", once: true } : undefined;
}

/** The message, or "" when there is nothing to say. */
export function alertText(alerts: readonly Alert[]): string {
  if (!alerts.length) return "";
  const n = (kind: Alert["kind"]) => alerts.filter((a) => a.kind === kind).length;
  const count = (kind: Alert["kind"], one: string, many: string) => n(kind) > 0 && (n(kind) === 1 ? `1 payment ${one}` : `${n(kind)} payments ${many}`);
  const lines = [
    n("outdated") > 0 && "Its records are older than payments it already made, so it paused everything",
    n("stopped") > 0 && "It has stopped running, so nothing is being paid",
    n("blind") > 0 && "It could not read your balances for over an hour, so nothing is being paid",
    count("approval", "waits for your approval", "wait for your approval"),
    count("failing", "keeps failing", "keep failing"),
    count("late", "is late", "are late"),
    n("money") > 0 && `Money is running low: it does not cover the next ${alerts.some((a) => a.soon) ? `${SOON_DAYS} days` : "2 weeks"}`,
    n("allowance") > 0 && "Your allowance is too small for the payments coming up",
    n("gas") > 0 && "Its wallet needs a little more BNB for network fees",
  ].filter((l) => typeof l === "string");
  return `Scrip needs you\n\n${lines.map((l) => `• ${l}`).join("\n")}\n\nOpen your dashboard for the details.`;
}

/** Which of these to tell now: a new one or one last told a day ago. Nobody is woken at night. */
export function toTell(s: State, alerts: readonly Alert[], now: number): boolean {
  const sent = s.alerts?.sent;
  if (!sent) return false;
  const hour = (now % (24 * HOUR_MS)) / HOUR_MS;
  if (hour < s.settings.sendFrom || hour >= s.settings.sendTo) return false;
  return alerts.some((a) => { const at = sent[a.key]; return at === undefined || (!a.once && now - at >= REPEAT_MS); });
}

/** Notes what was told. What was told long ago and is over is forgotten. */
export function told(s: State, alerts: readonly Alert[], now: number): void {
  if (!s.alerts) return;
  const sent = Object.entries(s.alerts.sent).filter(([, at]) => now - at < 2 * REPEAT_MS);
  s.alerts.sent = Object.fromEntries([...sent, ...alerts.map((a): [string, number] => [a.key, now])]);
  delete s.alerts.problem;
}
