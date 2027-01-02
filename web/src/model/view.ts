// Everything the dashboard shows, worked out from the records. The server and the demo both
// use this, so the demo behaves like the real thing. No disk or network access.

import {
  addDays, decideRound, isPayAddress, occurrences, openOccurrences, clean, refState, spentAlone, terms, toDay,
  type Check, type Day, type Decision, type Repeat, type Schedule, type Token,
} from "@scrip/core";
import { alertText, openAlerts, stoppedAlert } from "@scrip/agent/alerts";
import { review } from "@scrip/agent/owner";
import type { Allowance, Change, Money, Settings, State } from "@scrip/agent/records";

export const DAYS_AHEAD = 14;
/** A running agent looks every five minutes, so after this long without a word it is not running. */
const QUIET_MS = 15 * 60_000;

export interface Addresses {
  /** Receives private money. */
  pay: string;
  /** The agent's public BNB Chain wallet. */
  wallet: string;
  /** The allowance contract, once deployed. */
  contract?: string;
}

/** Something only the owner can decide. */
export interface Approval {
  key: string;
  /** A payment to let run on its own, or one date of it. */
  kind: "payment" | "date";
  scheduleId: string;
  ref?: string;
  due: Day;
  who: string;
  label: string;
  address: string;
  amount: bigint;
  token: Token;
  rhythm: string;
  repeats: boolean;
  critical: boolean;
  memo?: string;
  /** Sent back with the answer, so a change made meanwhile is not approved unseen. */
  terms: string;
  reasons: string[];
  checks: Check[];
}

export type Status = "auto" | "approved" | "approval" | "asks" | "paused" | "blocked" | "waiting" | "late" | "sending";

export interface Upcoming {
  ref: string;
  scheduleId: string;
  who: string;
  label: string;
  due: Day;
  amount: bigint;
  token: Token;
  status: Status;
  /** The money in this token runs out on this payment. */
  short: boolean;
  reason?: string;
}

export interface Payment {
  id: string;
  payeeId: string;
  who: string;
  label: string;
  amount: bigint;
  token: Token;
  rhythm: string;
  critical: boolean;
  state: "active" | "approval" | "paused" | "blocked" | "done" | "cancelled";
  start: Day;
  next?: { ref: string; due: Day };
  paid: number;
  memo?: string;
}

export interface Row {
  key: string;
  at: number;
  kind: "auto" | "approved" | "sending" | "failed" | "deposit" | "change";
  what: string;
  detail: string;
  amount?: bigint;
  token?: Token;
  tx?: string;
  /** Set when this was your answer about a payment. */
  answer?: "yes" | "no";
}

export interface View {
  now: number;
  company?: string;
  addresses: Addresses;
  agent: { at?: number; live: boolean; running: boolean; paused: boolean };
  limits: { perPayment: bigint; perDay: bigint; usedToday: bigint } & Settings;
  money: Partial<Record<Token, Money>>;
  gas?: bigint;
  /** What the allowance contract says. Missing until it was read. */
  allowance?: Allowance;
  /** What the owner's own wallet just read in the contract, when that is newer than `money`. */
  held?: Record<Token, bigint>;
  /** The token the charts show: the one most of the coming payments use. */
  token: Token;
  /** False until the agent has read the balances once. Not knowing is not the same as having nothing. */
  known: boolean;
  total: bigint;
  forecast: { day: Day; balance: bigint; paid: { who: string; amount: bigint }[] }[];
  short?: { token: Token; on: Day; missing: bigint };
  approvals: Approval[];
  upcoming: Upcoming[];
  payments: Payment[];
  payees: { id: string; name: string; address: string; blocked: boolean; paid: number; payments: number }[];
  history: Row[];
  /** What the agent could not do, in its own words. */
  concerns: string[];
  /** The bot's name when alerts are on, why its last message did not arrive, and what there is to say now. */
  alerts: { bot?: string; problem?: string; text: string };
  /** Whether this server can have Claude read an invoice. */
  claude?: boolean;
}

const EVERY: Record<Repeat, string> = { once: "Once", weekly: "Every week", biweekly: "Every 2 weeks", monthly: "Every month", yearly: "Every year" };

function rhythm(s: Schedule): string {
  if (s.repeat === "once" || !s.end) return EVERY[s.repeat];
  return "on" in s.end ? `${EVERY[s.repeat]} until ${s.end.on}` : `${EVERY[s.repeat]}, ${s.end.after} ${s.end.after === 1 ? "payment" : "payments"}`;
}

export const totalOf = (m: Money | undefined): bigint => (m ? m.private + m.arriving + m.wallet + m.contract : 0n);

/** Text from outside, cleaned but still in its own lines. */
const lines = (text: string) => text.split(/\r?\n/).map(clean).filter(Boolean).join("\n");

export function view(s: State, now: number, addresses: Addresses): View {
  const today = toDay(now);
  const name = (id: string) => clean(s.payees.find((p) => p.id === id)?.name ?? "Removed payee");
  const scheduleOf = new Map(s.schedules.map((x) => [x.id, x]));
  const money = s.report?.money ?? {};

  // Decided afresh, so an answer shows at once. Before the first round nothing is known about money, which is not the same as having none.
  const unknown = 10n ** 30n;
  const spendable = (t: Token) => {
    const free = money[t]?.private;
    return free === undefined ? unknown : free > s.settings.maxFee ? free - s.settings.maxFee : 0n;
  };
  const decisions = decideRound({ ...s, now, spendable: { USDC: spendable("USDC"), USDT: spendable("USDT") } }).map(
    (d): Decision => (d.action === "pay" && !isPayAddress(d.address) ? { ...d, action: "ask", reasons: ["the Pay Address is not valid"] } : d),
  );
  const decided = new Map(decisions.map((d) => [d.ref, d]));

  const approved = (x: Schedule) => {
    const payee = s.payees.find((p) => p.id === x.payeeId);
    return Boolean(payee && x.approvedTerms === terms(x, payee));
  };
  const blocked = (x: Schedule) => Boolean(s.payees.find((p) => p.id === x.payeeId)?.blocked);
  const nextOf = (x: Schedule) => openOccurrences(x, addDays(x.start > today ? x.start : today, 370), s)[0];
  const saidYes = (x: Schedule, ref: string) => s.answers[ref]?.answer === "approve" && s.answers[ref].terms === review(s, x.id).terms;

  const approvals = s.schedules.flatMap((x): Approval[] => {
    const next = nextOf(x);
    if (!next || blocked(x)) return [];
    const r = review(s, x.id);
    const item = (kind: Approval["kind"], due: Day, reasons: string[], ref?: string): Approval => ({
      key: ref ?? x.id, kind, scheduleId: x.id, ...(ref ? { ref } : {}), due, who: name(x.payeeId), label: clean(x.label), address: r.payee.address, amount: x.amount, token: x.token,
      rhythm: rhythm(x), repeats: x.repeat !== "once", critical: Boolean(x.critical), ...(x.memo ? { memo: lines(x.memo) } : {}), terms: r.terms, reasons: [...new Set(reasons)], checks: r.checks,
    });
    if (!approved(x)) return saidYes(x, next.ref) ? [] : [item("payment", next.due, [x.approvedTerms ? "It changed since you approved it" : "It is new, so it needs your yes once", ...r.warnings])];
    return decisions.filter((d) => d.scheduleId === x.id && d.action === "ask").map((d) => item("date", d.due, d.reasons, d.ref));
  });

  const status = (x: Schedule, ref: string, due: Day): { status: Status; reason?: string } => {
    if (blocked(x)) return { status: "blocked" };
    if (s.policy.paused || x.paused) return { status: "paused" };
    const d = decided.get(ref);
    if (d?.action === "wait") return { status: "waiting", reason: d.reasons[0]! };
    if (d?.action === "pay") return { status: due < today ? "late" : d.ownerApproved ? "approved" : "auto" };
    if (saidYes(x, ref)) return { status: "approved" };
    if (d?.action === "ask" || !approved(x)) return { status: "approval" };
    return { status: x.amount > s.policy.perPaymentCap || x.amount > s.policy.dailyCap ? "asks" : "auto" };
  };
  const last = addDays(today, DAYS_AHEAD);
  const upcoming = s.schedules
    .flatMap((x) => {
      const going = occurrences(x, last).filter((o) => refState(s.journal, o.ref) === "in-flight").map((o) => ({ ...o, going: true }));
      return [...openOccurrences(x, last, s).map((o) => ({ ...o, going: false })), ...going].map((o): Upcoming => ({
        ref: o.ref, scheduleId: x.id, who: name(x.payeeId), label: clean(x.label), due: o.due, amount: x.amount, token: x.token, short: false,
        ...(o.going ? { status: "sending" as const } : status(x, o.ref, o.due)),
      }));
    })
    .sort((a, b) => a.due.localeCompare(b.due) || a.who.localeCompare(b.who));

  // What is already on its way has left the balance; what is paused or blocked will not leave it.
  const counts = (u: Upcoming) => !["sending", "paused", "blocked"].includes(u.status);
  const left: Record<Token, bigint> = { USDC: totalOf(money.USDC), USDT: totalOf(money.USDT) };
  const known = Boolean(money.USDC ?? money.USDT);
  let short: View["short"];
  for (const u of upcoming.filter(counts)) {
    left[u.token] -= u.amount;
    const m = money[u.token];
    if (!m || m.settling || left[u.token] >= 0n) continue;
    u.short = true;
    if (!short || short.token === u.token) short = { token: u.token, on: short?.on ?? (u.due < today ? today : u.due), missing: -left[u.token] };
  }

  const due = (t: Token) => upcoming.filter((u) => u.token === t).reduce((n, u) => n + u.amount, 0n);
  const token: Token = short?.token ?? (due("USDT") > due("USDC") || (due("USDC") === 0n && totalOf(money.USDT) > totalOf(money.USDC)) ? "USDT" : "USDC");
  let balance = totalOf(money[token]);
  const forecast = Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => {
    const day = addDays(today, i);
    const paid = upcoming.filter((u) => u.token === token && counts(u) && (u.due === day || (i === 0 && u.due < today))).map((u) => ({ who: u.who, amount: u.amount }));
    for (const p of paid) balance -= p.amount;
    return { day, balance, paid };
  });

  const settled = s.journal.filter((t) => t.status === "settled").flatMap((t) => t.items);
  const payments = s.schedules.map((x): Payment => {
    const next = nextOf(x);
    const state = x.cancelled ? "cancelled" : !next ? "done" : blocked(x) ? "blocked" : x.paused ? "paused" : approved(x) || saidYes(x, next.ref) ? "active" : "approval";
    return {
      id: x.id, payeeId: x.payeeId, who: name(x.payeeId), label: clean(x.label), amount: x.amount, token: x.token, rhythm: rhythm(x), critical: Boolean(x.critical), state, start: x.start,
      ...(next ? { next: { ref: next.ref, due: next.due } } : {}), paid: settled.filter((i) => i.scheduleId === x.id).length, ...(x.memo ? { memo: lines(x.memo) } : {}),
    };
  });

  return {
    now, addresses, ...(s.company ? { company: clean(s.company) } : {}),
    agent: { ...(s.report ? { at: s.report.at } : {}), live: Boolean(s.report?.live), running: Boolean(s.report && now - s.report.at < QUIET_MS), paused: s.policy.paused },
    limits: { perPayment: s.policy.perPaymentCap, perDay: s.policy.dailyCap, usedToday: spentAlone(s.journal, now), ...s.settings },
    money, ...(s.report?.gas === undefined ? {} : { gas: s.report.gas }), ...(s.report?.allowance ? { allowance: s.report.allowance } : {}), token, known, total: totalOf(money.USDC) + totalOf(money.USDT), forecast, ...(short ? { short } : {}),
    approvals, upcoming, payments,
    payees: s.payees.map((p) => ({
      id: p.id, name: clean(p.name), address: p.address, blocked: Boolean(p.blocked), paid: settled.filter((i) => i.payeeId === p.id).length, payments: s.schedules.filter((x) => x.payeeId === p.id && !x.cancelled).length,
    })),
    history: history(s, name, scheduleOf), concerns: (s.report?.concerns ?? []).map(clean),
    // Never the token: whoever has it can write as the bot.
    alerts: { ...(s.alerts ? { bot: s.alerts.bot } : {}), ...(s.alerts?.problem ? { problem: s.alerts.problem } : {}), text: alertText([stoppedAlert(s, now) ?? [], openAlerts(s, now)].flat()) },
  };
}

function history(s: State, name: (id: string) => string, scheduleOf: Map<string, Schedule>): Row[] {
  const rows: Row[] = [];
  for (const t of s.journal) {
    for (const i of t.items) {
      const label = clean(scheduleOf.get(i.scheduleId)?.label ?? i.scheduleId);
      const row = { key: `${t.id}:${i.ref}`, at: t.createdAt, amount: i.amount, token: i.token };
      if (t.status === "settled") rows.push({ ...row, kind: i.ownerApproved ? "approved" : "auto", what: `Paid ${name(i.payeeId)}`, detail: `${label}. ${i.ownerApproved ? "You approved this payment" : "Approved payment, inside your limits"}`, ...(t.txHash ? { tx: t.txHash } : {}) });
      else if (t.status === "failed") rows.push({ ...row, kind: "failed", what: `Could not pay ${name(i.payeeId)}`, detail: `${label}. ${clean(t.error ?? "No answer")}. A retry cannot pay twice` });
      else rows.push({ ...row, kind: "sending", what: `Paying ${name(i.payeeId)}`, detail: `${label}. Waiting for BNB Chain to confirm` });
    }
  }
  for (const d of s.deposits) {
    const detail = { sent: "Waiting for BNB Chain to confirm", landed: d.amount % s.settings.roundTo ? "Moved ahead of time. It was all there was" : "Moved ahead of time, in a round amount", expired: "It did not go through, and no money moved" }[d.status];
    rows.push({ key: d.id, at: d.createdAt, kind: d.status === "expired" ? "failed" : d.status === "sent" ? "sending" : "deposit", what: "Moved to the private balance", detail, amount: d.amount, token: d.token });
  }
  (s.log ?? []).forEach((l: Change, i) => {
    const answer = /^Approved /.test(l.text) ? "yes" : /^(Turned down|Cancelled) /.test(l.text) ? "no" : undefined;
    rows.push({ key: `log${i}-${l.at}`, at: l.at, kind: "change", what: clean(l.text), detail: answer ? "Decided by you" : "Changed by you", ...(answer ? { answer } : {}) });
  });
  return rows.sort((a, b) => b.at - a.at);
}
