// Keeps the records in a SQLite file, which flushes each change to disk and
// keeps two processes from changing it at once.

import { DatabaseSync } from "node:sqlite";
import { Vault, type Drawer } from "./state.ts";

const SQLITE_BUSY = 5;

class File implements Drawer {
  readonly #db: DatabaseSync;
  readonly #path: string;
  #runner: DatabaseSync | undefined;

  constructor(path: string) {
    this.#path = path;
    this.#db = new DatabaseSync(path, { timeout: 10_000 });
    this.#db.exec("PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK (id = 1), sealed BLOB NOT NULL) STRICT");
  }

  read(): Uint8Array | undefined {
    return this.#db.prepare("SELECT sealed FROM state WHERE id = 1").get()?.["sealed"] as Uint8Array | undefined;
  }

  write(sealed: Uint8Array): void {
    this.#db.prepare("INSERT INTO state (id, sealed) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed").run(sealed);
  }

  step<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.#db.exec("COMMIT");
      return result;
    } catch (e) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw e;
    }
  }

  /** The system frees this even after a crash. */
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

export const openFile = (path: string, key: Uint8Array): Vault => new Vault(new File(path), key);
