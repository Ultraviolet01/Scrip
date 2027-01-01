// Sends payments and finds out what became of them.
//
// Order matters: a transfer is written to the journal with the notes it spends
// before anything leaves this machine. Whatever fails after that, the next
// attempt must spend one of the same notes, so both can never land.

import { randomUUID } from "node:crypto";
import { markDead, markFailed, markSent, markSettled, notesToReuse, prepare, recordRequest, unresolved, type Item, type Journal, type Token, type Transfer } from "@scrip/core";
import type { Hex } from "viem";
import type { Chain } from "./chain.ts";
import { ServiceError } from "./http.ts";
import type { Backend, Indexer } from "./services.ts";
import { type Note, NotEnough, type Wallet } from "./wallet.ts";

/** Nothing is wrong, but this payment has to wait for an earlier transfer to finish. */
export class Busy extends Error {
  constructor() {
    super("an earlier attempt may still land and its note is not free, so nothing is sent yet");
    this.name = "Busy";
  }
}

/**
 * Keeps the journal. `save` must not return before the journal is safely stored.
 * If it throws, a new transfer is not sent, so it is also the last place to stop one.
 */
export interface Store {
  load(): Promise<Journal>;
  save(journal: Journal): Promise<void>;
}

export interface PayerOptions {
  wallet: Wallet;
  backend: Backend;
  indexer: Indexer;
  chain: Chain;
  store: Store;
  /** The most to pay AnomaPay for one transfer, in the token's smallest unit. */
  maxFee: bigint;
  now?: () => number;
}

/** A transfer the service never acknowledged is given up on after this long. */
export const NO_ANSWER_MS = 10 * 60_000;
/** One it did acknowledge, after this long. */
export const TOO_SLOW_MS = 2 * 3_600_000;

export class Payer {
  readonly #o: PayerOptions;
  readonly #now: () => number;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: PayerOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  /** One thing at a time: two sends at once could each miss the other's notes. */
  #alone<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => {});
    return result;
  }

  /** Unspent notes not already promised to another transfer. */
  async #free(journal: Journal): Promise<Note[]> {
    const taken = new Set(journal.filter((t) => t.status !== "failed").flatMap((t) => t.notes));
    return (await this.#o.wallet.notes(this.#o.indexer)).filter((n) => !taken.has(n.nullifier));
  }

  /** Private money free to spend now. Fees come on top of payments, so leave room for `maxFee`. */
  async balance(): Promise<Record<Token, bigint>> {
    const free = await this.#free(await this.#o.store.load());
    const of = (t: Token) => free.filter((n) => n.token === t).reduce((s, n) => s + n.quantity, 0n);
    return { USDC: of("USDC"), USDT: of("USDT") };
  }

  /**
   * Notes of ours that were spent by something the journal does not know. Every transfer is written down
   * first, so there are none, unless the journal is an old copy or another agent uses the same keys.
   */
  async unknown(): Promise<Hex[]> {
    const spent = await this.#o.wallet.spent(this.#o.indexer);
    const known = new Set((await this.#o.store.load()).filter((t) => !t.dead).flatMap((t) => t.notes));
    return [...spent].filter((n) => !known.has(n));
  }

  /**
   * Sends payments in one token as one transfer. Returns once the service has it,
   * or once it is clear that it may or may not have it; `settle` finds out which.
   */
  pay(items: Item[]): Promise<Transfer> {
    return this.#alone(async () => {
      const { wallet, backend, store } = this.#o;
      let journal = await store.load();
      const mustSpend = notesToReuse(journal, items.map((i) => i.ref));
      const notes = await this.#free(journal);
      if (mustSpend.some((group) => !notes.some((n) => group.includes(n.nullifier)))) {
        throw new Busy();
      }
      const network = await backend.network();
      const fee = await this.#fee(items, notes, mustSpend);
      const built = wallet.build({ items, notes, mustSpend, fee, network, sign: true });

      const id = randomUUID();
      journal = markSent(prepare(journal, { id, items, notes: built.notes, outputs: built.outputs, now: this.#now() }), id);
      await store.save(journal);
      try {
        journal = recordRequest(journal, id, await backend.submit(built.parameters));
      } catch (e) {
        // A clear refusal is a failure. Anything else may have gone through.
        if (!(e instanceof ServiceError)) throw e;
        if (e.status === undefined || e.status < 400 || e.status >= 500 || e.status === 408) return journal.at(-1)!;
        journal = markFailed(journal, id, e.message);
      }
      await store.save(journal);
      return journal.at(-1)!;
    });
  }

  /** The fee depends on how many notes are used, which depends on the fee. A few rounds settle it. */
  async #fee(items: Item[], notes: Note[], mustSpend: string[][]): Promise<bigint> {
    const { wallet, backend, maxFee } = this.#o;
    const network = await backend.network();
    let fee = 1n; // not zero, so the note that carries the fee is counted
    for (let i = 0; i < 6; i++) {
      const asked = await backend.fee(items[0]!.token, wallet.build({ items, notes, mustSpend, fee, network, sign: false }).parameters);
      if (asked > maxFee) throw new Error("AnomaPay's fee is above your limit");
      if (asked <= fee) return fee === 1n ? asked : fee;
      fee = asked;
    }
    throw new Error("AnomaPay's fee did not settle");
  }

  /** Brings the journal up to date with the chain. Returns what the owner should know. */
  settle(): Promise<string[]> {
    return this.#alone(async () => {
      const { store, chain, backend, wallet, indexer } = this.#o;
      const concerns: string[] = [];
      for (const { id } of unresolved(await store.load())) {
        let journal = await store.load();
        const t = unresolved(journal).find((x) => x.id === id);
        if (!t) continue; // settled meanwhile, through a transfer that shares its note
        const inFlight = t.status !== "failed";
        const reply = inFlight && t.requestId ? await backend.status(t.requestId).catch(() => undefined) : undefined;
        let outcome = await chain
          .outcome({ notes: t.notes as Hex[], outputs: t.outputs as Hex[], since: t.createdAt, ...(reply?.txHash ? { txHash: reply.txHash } : {}) })
          .catch(() => undefined);
        if (outcome?.state === "unclear") {
          // Nodes forget what spent a note after a day or two. Our own change still tells.
          const txHash = await wallet.arrival(t.outputs as Hex[], indexer).catch(() => undefined);
          if (txHash) outcome = { state: "landed", txHash };
        }
        const age = this.#now() - t.createdAt;

        if (outcome?.state === "landed") journal = markSettled(journal, id, outcome.txHash);
        else if (outcome?.state === "dead") journal = markDead(journal, id, "its private note was spent by something else");
        else if (outcome?.state === "unclear") concerns.push(`${t.items.map((i) => i.ref).join(", ")}: the money moved, but whether it was this payment could not be confirmed`);
        else if (!outcome) concerns.push(`${t.items.map((i) => i.ref).join(", ")}: BNB Chain could not be asked`);
        else if (inFlight && reply?.status === "failed") journal = markFailed(journal, id, reply.error ?? "AnomaPay could not process it");
        else if (inFlight && age > (t.requestId ? TOO_SLOW_MS : NO_ANSWER_MS)) journal = markFailed(journal, id, t.requestId ? "AnomaPay took too long" : "no answer from AnomaPay");
        else continue;
        await store.save(journal);
      }
      return concerns;
    });
  }
}

export { NotEnough };
