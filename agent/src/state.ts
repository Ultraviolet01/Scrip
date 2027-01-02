// Everything the agent remembers: one encrypted record, kept in a drawer.
//
// A drawer makes each change all-or-nothing and stores it before going on. An old copy of the
// records does not know about later payments; the agent checks for that before it pays.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { emptyState, fromJson, toJson, type State } from "./records.ts";

const AAD = Buffer.from("scrip-state-v1");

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

/** Where the sealed records are kept: a file, or a cloud's own storage. */
export interface Drawer {
  read(): Uint8Array | undefined;
  write(sealed: Uint8Array): void;
  /** Does `work` as one step: all of it or nothing, with nobody else in between. */
  step<T>(work: () => T): T;
  /** Two agents on one set of records could each miss what the other sends, so this refuses the second. */
  becomeRunner(): void;
  close(): void;
}

export class Vault {
  readonly #drawer: Drawer;
  readonly #key: Uint8Array;

  constructor(drawer: Drawer, key: Uint8Array) {
    this.#drawer = drawer;
    this.#key = key;
  }

  load(): State {
    const sealed = this.#drawer.read();
    return sealed ? open(this.#key, sealed) : emptyState();
  }

  /** Changes the records as one step. If `change` throws, nothing changes. */
  update<T>(change: (state: State) => T): T {
    return this.#drawer.step(() => {
      const state = this.load();
      const result = change(state);
      this.#drawer.write(seal(this.#key, state));
      return result;
    });
  }

  becomeRunner(): void {
    this.#drawer.becomeRunner();
  }

  close(): void {
    this.#drawer.close();
  }
}
