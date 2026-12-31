// Shared by the tests and the demo. Addresses are placeholders, not real Pay Addresses.

import type { RoundInput } from "./decide.ts";
import { terms } from "./schedule.ts";
import type { Payee, Schedule } from "./types.ts";

export const usd = (n: number): bigint => BigInt(Math.round(n * 100)) * 10n ** 16n;
export const at = (day: string, time = "12:00"): number => Date.parse(`${day}T${time}:00Z`);

export const ada: Payee = { id: "ada", name: "Ada Obi", address: "pay-address-ada" };
export const north: Payee = { id: "north", name: "Northwind Hosting", address: "pay-address-north" };

export const schedule = (s: Partial<Schedule> = {}): Schedule => ({
  id: "ada-pay", payeeId: "ada", label: "Salary", amount: usd(500), token: "USDC", repeat: "monthly", start: "2027-01-15", ...s,
});

export const approved = (s: Schedule, payee: Payee): Schedule => ({ ...s, approvedTerms: terms(s, payee) });

export const round = (x: Partial<RoundInput> = {}): RoundInput => ({
  now: at("2027-01-15"),
  policy: { paused: false, perPaymentCap: usd(1000), dailyCap: usd(2000) },
  payees: [ada, north],
  schedules: [approved(schedule(), ada)],
  journal: [],
  answers: {},
  spendable: { USDC: usd(5000), USDT: 0n },
  ...x,
});
