// The shapes every rule works on. Money is in the token's smallest unit, as bigint.
// USDC and USDT both have 18 decimals on BNB Chain, so limits compare them one to one.

/** A calendar day in UTC, YYYY-MM-DD. */
export type Day = string;

export type Token = "USDC" | "USDT";
export type Repeat = "once" | "weekly" | "biweekly" | "monthly" | "yearly";

export interface Payee {
  id: string;
  name: string;
  /** AnomaPay Pay Address. */
  address: string;
  blocked?: boolean;
}

export interface Schedule {
  id: string;
  payeeId: string;
  label: string;
  amount: bigint;
  token: Token;
  repeat: Repeat;
  /** First payment date. */
  start: Day;
  /** Last day a payment may fall on, or how many payment dates there are. Neither: no end. */
  end?: { on: Day } | { after: number };
  /** Paid first when money is short. */
  critical?: boolean;
  paused?: boolean;
  cancelled?: boolean;
  /** References of single payments the owner chose to skip. */
  skipped?: string[];
  /** Text from an invoice. Untrusted. */
  memo?: string;
  /** What the owner approved: the value of `terms()` at that moment. */
  approvedTerms?: string;
}

/** One payment of a schedule. */
export interface Occurrence {
  ref: string;
  due: Day;
  /** 1 for the first payment date, 2 for the second, and so on. */
  n: number;
}

export interface Policy {
  paused: boolean;
  /** A single payment above this always goes to the owner. */
  perPaymentCap: bigint;
  /** The most the agent may pay on its own in any 24 hours. */
  dailyCap: bigint;
}

/** The owner's answer about one payment. An approval only counts for the terms it was given on. */
export interface OwnerAnswer {
  answer: "approve" | "reject";
  terms: string;
  /** When it was given. */
  at?: number;
}
