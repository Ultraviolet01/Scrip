import type { Day } from "./types.ts";

const DAY_MS = 86_400_000;

export const toDay = (ms: number): Day => new Date(ms).toISOString().slice(0, 10);

const parse = (day: Day) => Date.parse(`${day}T00:00:00Z`);

/** Whether this is a real calendar day: 2027-02-29 is not. */
export const isDay = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const ms = parse(s);
  return !Number.isNaN(ms) && toDay(ms) === s;
};

export const addDays = (day: Day, n: number): Day => toDay(parse(day) + n * DAY_MS);

/** Whole days from `a` to `b`; negative when `b` is earlier. */
export const daysBetween = (a: Day, b: Day): number => Math.round((parse(b) - parse(a)) / DAY_MS);

/**
 * The same day of the month, `n` months on, or that month's last day when it is
 * shorter. Always counted from the first date, so the 31st comes back after February.
 */
export function addMonths(day: Day, n: number): Day {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7)) - 1 + n;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toDay(Date.UTC(year, month, Math.min(Number(day.slice(8, 10)), last)));
}
