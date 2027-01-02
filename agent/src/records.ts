// The shape of everything the agent remembers. No disk or network access, so the
// dashboard's demo can use it in a browser.

import type { Day, Decision, Forecast, Journal, OwnerAnswer, Payee, Policy, Schedule, Token } from "@scrip/core";
import type { Hex } from "viem";

export interface DepositRecord {
  id: string;
  token: Token;
  amount: bigint;
  /** Permit2 nonce: once it is used on chain, this deposit landed. */
  nonce: bigint;
  /** In seconds. Past it, an unused permit can never land. */
  deadline: number;
  /** Nullifier of the private note it creates. */
  note: Hex;
  createdAt: number;
  status: "sent" | "landed" | "expired";
}

export interface Settings {
  /** The most to pay AnomaPay for one transfer. */
  maxFee: bigint;
  /** Money moves to the private balance in multiples of this, so payroll totals do not show. */
  roundTo: bigint;
  /** How many days ahead of a payment its money is moved. */
  leadDays: number;
  /** Payments go out at a random time between these UTC hours. */
  sendFrom: number;
  sendTo: number;
}

/** What the last round saw and did, for the owner. */
export interface Report {
  at: number;
  /** False: a preview, nothing was sent. */
  live: boolean;
  decisions: Decision[];
  /** Things that need the owner's attention. */
  concerns: string[];
  /** Money that will run out in the next 14 days, by token. */
  short: { token: Token; on: Day; missing: bigint }[];
  upcoming: Forecast["upcoming"];
  /** What the agent could read of your money. A token is missing when it could not be read. */
  money?: Partial<Record<Token, Money>>;
  /** BNB in the agent's wallet. */
  gas?: bigint;
  /** What the allowance contract says. Missing without one, or when it could not be read. */
  allowance?: Allowance;
  /** Since when the private balance could not be read. */
  blindSince?: number;
}

export const OUTDATED = "these records are older than payments already made, as after restoring an old copy, so everything is paused. Ask your payees what arrived, skip the payments that were already made, and then resume";

/** How the concerns begin that only the owner can solve. */
export const CONCERNS = { allowance: "the allowance does not cover", gas: "the agent's wallet is low on BNB" } as const;

/** Where the money in one token is. */
export interface Money {
  /** Private balance, free to spend now. */
  private: bigint;
  /** On its way to the private balance. */
  arriving: bigint;
  /** In the agent's public wallet. */
  wallet: bigint;
  /** In the allowance contract. */
  contract: bigint;
  /** What the contract lets the agent take right now. */
  drawable: bigint;
  /** A transfer is on its way, so its change is missing from `private` for now. */
  settling: boolean;
}

/** How much of one token the agent may take out of the contract in any `window` seconds. */
export interface AllowanceLimit {
  cap: bigint;
  window: number;
  /** In seconds. Nothing can be taken from then on. Zero: no end. */
  until: number;
}

/** The rules in the allowance contract. Only the wallet that owns it can change them, never the agent. */
export interface Allowance {
  owner: string;
  /** The key that may take money. */
  agent: string;
  locked: boolean;
  limits: Record<Token, AllowanceLimit>;
}

/** Where to tell the owner that something needs them. */
export interface AlertSettings {
  /** The Telegram bot's token. Whoever has it can write as the bot. */
  token: string;
  /** The owner's private chat with the bot. */
  chat: number;
  /** The bot's username. */
  bot: string;
  /** When each open problem was last told. */
  sent: Record<string, number>;
  /** Why the last message did not arrive. */
  problem?: string;
}

/** Something the owner changed. */
export interface Change {
  at: number;
  text: string;
}

export interface State {
  /** The owner's name for their company. Only the dashboard shows it. */
  company?: string;
  payees: Payee[];
  schedules: Schedule[];
  answers: Record<string, OwnerAnswer>;
  policy: Policy;
  settings: Settings;
  journal: Journal;
  deposits: DepositRecord[];
  report?: Report;
  /** These records are older than payments already made. Everything stays paused until the owner resumes. */
  outdated?: boolean;
  /** Notes spent by payments these records do not know, once the owner has been told. */
  before?: string[];
  /** Missing: alerts are off. */
  alerts?: AlertSettings;
  /** A bot that waits for its owner to press Start. */
  opening?: { token: string; bot: string; code: string; until: number };
  /** Who is signed in to the dashboard: fingerprints only, and until when. */
  sessions?: Record<string, number>;
  /** Invoices Claude read on this day. */
  reads?: { day: number; count: number };
  /** The owner's last changes, oldest first. */
  log?: Change[];
}

const usd = (n: number) => BigInt(n) * 10n ** 18n;

/** Limits start at zero, so nothing is paid alone until the owner sets them. */
export const emptyState = (): State => ({
  payees: [],
  schedules: [],
  answers: {},
  policy: { paused: false, perPaymentCap: 0n, dailyCap: 0n },
  settings: { maxFee: usd(1), roundTo: usd(50), leadDays: 3, sendFrom: 8, sendTo: 18 },
  journal: [],
  deposits: [],
});

const write = (_: string, v: unknown) => (typeof v === "bigint" ? { $big: v.toString() } : v);
const read = (_: string, v: any) => (v && typeof v === "object" && typeof v.$big === "string" ? BigInt(v.$big) : v);

/** JSON that keeps whole numbers of any size. */
export const toJson = (value: unknown): string => JSON.stringify(value, write);
export const fromJson = (text: string): any => JSON.parse(text, read);
