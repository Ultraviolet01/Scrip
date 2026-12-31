import { addDays, toDay } from "./dates.ts";
import { openOccurrences, type RoundInput } from "./decide.ts";
import type { Day, Token } from "./types.ts";

export interface Forecast {
  token: Token;
  /** Everything due from now to the end of the window, overdue included. */
  total: bigint;
  upcoming: { ref: string; due: Day; amount: bigint }[];
  /** The first day the money runs out, and how much is missing by the end of the window. */
  short?: { on: Day; missing: bigint };
}

/** What the next `days` days need, so the owner hears about a shortfall before payday. Paused payments are left out. */
export function forecast(x: Omit<RoundInput, "policy">, token: Token, days = 14): Forecast {
  const today = toDay(x.now);
  const upcoming = x.schedules
    .filter((s) => s.token === token && !s.paused && !x.payees.find((p) => p.id === s.payeeId)?.blocked)
    .flatMap((s) => openOccurrences(s, addDays(today, days), x).map((o) => ({ ref: o.ref, due: o.due < today ? today : o.due, amount: s.amount })))
    .sort((a, b) => a.due.localeCompare(b.due) || a.ref.localeCompare(b.ref));
  let left = x.spendable[token];
  let on: Day | undefined;
  for (const u of upcoming) {
    left -= u.amount;
    if (left < 0n) on ??= u.due;
  }
  const total = upcoming.reduce((s, u) => s + u.amount, 0n);
  return { token, total, upcoming, ...(on ? { short: { on, missing: -left } } : {}) };
}
