// Everything the agent remembers: one encrypted record in a SQLite file.
//
// SQLite makes each change all-or-nothing, flushes it to disk before going on, and
// keeps two processes from changing it at once. Never restore an old copy of the
// file: it would not know about later payments.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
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
}

export interface State {
  payees: Payee[];
  schedules: Schedule[];
  answers: Record<string, OwnerAnswer>;
  policy: Policy;
  settings: Settings;
  journal: Journal;
  deposits: DepositRecord[];
  report?: Report;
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

const AAD = Buffer.from("scrip-state-v1");
const write = (_: string, v: unknown) => (typeof v === "bigint" ? { $big: v.toString() } : v);
const read = (_: string, v: any) => (v && typeof v === "object" && typeof v.$big === "string" ? BigInt(v.$big) : v);

function seal(key: Uint8Array, state: State): Uint8Array {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv).setAAD(AAD);
  const body = Buffer.concat([c.update(JSON.stringify(state, write), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

function open(key: Uint8Array, sealed: Uint8Array): State {
  const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12)).setAAD(AAD).setAuthTag(sealed.subarray(12, 28));
  try {
    return JSON.parse(Buffer.concat([d.update(sealed.subarray(28)), d.final()]).toString("utf8"), read);
  } catch {
    throw new Error("the records cannot be read: wrong secret, or the file is damaged");
  }
}

export class Vault {
  readonly #db: DatabaseSync;
  readonly #key: Uint8Array;
  readonly #path: string;
  #runner: DatabaseSync | undefined;

  constructor(path: string, key: Uint8Array) {
    this.#path = path;
    this.#key = key;
    this.#db = new DatabaseSync(path, { timeout: 10_000 });
    this.#db.exec("PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK (id = 1), sealed BLOB NOT NULL) STRICT");
  }

  load(): State {
    const row = this.#db.prepare("SELECT sealed FROM state WHERE id = 1").get();
    return row ? open(this.#key, row["sealed"] as Uint8Array) : emptyState();
  }

  /** Changes the records as one step. If `change` throws, nothing changes. */
  update<T>(change: (state: State) => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const state = this.load();
      const result = change(state);
      this.#db.prepare("INSERT INTO state (id, sealed) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed").run(seal(this.#key, state));
      this.#db.exec("COMMIT");
      return result;
    } catch (e) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Two agents on one set of records could each miss what the other sends. The system frees this even after a crash. */
  becomeRunner(): void {
    if (this.#runner) return;
    const db = new DatabaseSync(`${this.#path}.lock`, { timeout: 0 });
    try {
      db.exec("BEGIN EXCLUSIVE");
    } catch {
      db.close();
      throw new Error("another agent is already running on these records");
    }
    this.#runner = db;
  }

  close(): void {
    this.#runner?.close();
    this.#runner = undefined;
    this.#db.close();
  }
}
