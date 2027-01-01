// Everything the agent remembers: one encrypted record in a SQLite file.
//
// SQLite makes each change all-or-nothing, flushes it to disk before going on, and
// keeps two processes from changing it at once. An old copy of the file does not
// know about later payments; the agent checks for that before it pays.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { emptyState, fromJson, toJson, type State } from "./records.ts";

const AAD = Buffer.from("scrip-state-v1");
const SQLITE_BUSY = 5;

function seal(key: Uint8Array, state: State): Uint8Array {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv).setAAD(AAD);
  const body = Buffer.concat([c.update(toJson(state), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

function open(key: Uint8Array, sealed: Uint8Array): State {
  const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12)).setAAD(AAD).setAuthTag(sealed.subarray(12, 28));
  try {
    return fromJson(Buffer.concat([d.update(sealed.subarray(28)), d.final()]).toString("utf8"));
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
    } catch (e) {
      db.close();
      throw (e as { errcode?: number }).errcode === SQLITE_BUSY ? new Error("another agent is already running on these records") : e;
    }
    this.#runner = db;
  }

  close(): void {
    this.#runner?.close();
    this.#runner = undefined;
    this.#db.close();
  }
}
