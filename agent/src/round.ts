// One round of the agent's work: find out what happened, pay what is due, move money
// for what is coming, and write a report. Safe to stop at any point and run again.

import { createHmac } from "node:crypto";
import { decideRound, forecast, terms, toDay, type Decision, type Item, type Journal, type Token } from "@scrip/core";
import { Busy, isPayAddress, NotEnough, Payer, type Backend, type Chain, type Indexer, type Store, type Wallet } from "@scrip/anoma";
import type { LocalAccount } from "viem";
import { differences } from "./allowance.ts";
import { markOutdated, note } from "./owner.ts";
import { OUTDATED, type Money, type Report, type State } from "./records.ts";
import type { Vault } from "./state.ts";
import { arriving, settleDeposits, topUp, type TopUp } from "./topup.ts";
import type { Treasury } from "./treasury.ts";

/** Payments in one transfer. More means fewer fees but longer proving. */
const MAX_BATCH = 10;
const FIRST_RETRY_MS = 15 * 60_000;
const LAST_RETRY_MS = 6 * 3_600_000;
const TOKENS = ["USDC", "USDT"] as const;

export interface AgentParts {
  vault: Vault;
  wallet: Wallet;
  backend: Backend;
  indexer: Indexer;
  chain: Chain;
  treasury: Treasury;
  account: LocalAccount;
  timingKey: Uint8Array;
  now?: () => number;
}

class Stopped extends Error {}

/** Whether the owner still wants exactly this payment. */
export function stillWanted(s: State, i: Item): boolean {
  const schedule = s.schedules.find((x) => x.id === i.scheduleId);
  const payee = s.payees.find((p) => p.id === i.payeeId);
  if (!schedule || !payee || s.policy.paused || payee.blocked || schedule.paused || schedule.cancelled || schedule.skipped?.includes(i.ref)) return false;
  if (payee.address !== i.address || schedule.amount !== i.amount || schedule.token !== i.token) return false;
  const current = terms(schedule, payee);
  const answer = s.answers[i.ref];
  if (answer?.answer === "reject") return false;
  return i.ownerApproved ? answer?.answer === "approve" && answer.terms === current : schedule.approvedTerms === current;
}

export class Agent {
  readonly #x: AgentParts;
  readonly #now: () => number;

  constructor(parts: AgentParts) {
    this.#x = parts;
    this.#now = parts.now ?? Date.now;
  }

  #payer(maxFee: bigint): Payer {
    const { vault, wallet, backend, indexer, chain } = this.#x;
    const store: Store = {
      load: async () => vault.load().journal,
      save: async (journal: Journal) =>
        vault.update((s) => {
          // The owner may have pressed pause while the fee was being asked. This is the last moment to notice.
          const fresh = journal.filter((t) => !s.journal.some((o) => o.id === t.id));
          if (!fresh.flatMap((t) => t.items).every((i) => stillWanted(s, i))) throw new Stopped("you changed this payment just before it was sent, so it was not sent");
          s.journal = journal;
        }),
    };
    return new Payer({ wallet, backend, indexer, chain, store, maxFee, now: this.#now });
  }

  /** `live: false` only looks: it sends nothing and moves nothing. */
  async round({ live }: { live: boolean }): Promise<Report> {
    const { vault, treasury } = this.#x;
    const concerns: string[] = [];
    const attempt = async <T>(what: string, work: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await work();
      } catch (e) {
        concerns.push(`${what}: ${e instanceof Error ? e.message.split("\n")[0] : "failed"}`);
        return undefined;
      }
    };
    const top: TopUp = { ...this.#x, now: this.#now };
    const payer = this.#payer(vault.load().settings.maxFee);

    if (live) {
      await attempt("checking earlier payments", async () => concerns.push(...(await payer.settle())));
      await attempt("checking earlier deposits", () => settleDeposits(top));
    }
    let free = await attempt("reading the private balance", async () => {
      // Old records would pay again what was paid since, so without this check nothing is paid.
      const before = new Set(vault.load().before), unknown = live ? (await payer.unknown()).filter((n) => !before.has(n)) : [];
      if (unknown.length) vault.update((s) => markOutdated(s, unknown, this.#now()));
      return payer.balance();
    });
    if (vault.load().outdated) concerns.push(OUTDATED);
    const decisions = this.#decide(vault.load(), free);

    if (live && free) {
      await this.#pay(payer, decisions, concerns);
      free = await attempt("reading the private balance", () => payer.balance());
      if (free) await attempt("moving money to the private balance", () => topUp(top, free!, concerns));
    }

    const s = vault.load();
    const short: Report["short"] = [], upcoming: Report["upcoming"] = [], money: NonNullable<Report["money"]> = {};
    const coming = free && (await attempt("adding up your money", () => arriving(top)));
    for (const token of TOKENS) {
      const settling = s.journal.some((t) => (t.status === "sent" || t.status === "prepared") && t.items[0]?.token === token);
      const m = coming && (await attempt("adding up your money", async (): Promise<Money> => {
        const arrived = coming.filter((d) => d.token === token && d.status === "landed").reduce((n, d) => n + d.amount, 0n);
        const [wallet, contract, drawable] = await Promise.all([treasury.wallet(token), treasury.held(token), treasury.available(token)]);
        return { private: free![token], arriving: arrived, wallet, contract, drawable, settling };
      }));
      if (m) money[token] = m;
      const funds = m ? m.private + m.arriving + m.wallet + m.contract : 0n;
      const f = forecast({ ...s, now: this.#now(), spendable: { USDC: 0n, USDT: 0n, [token]: funds } }, token);
      upcoming.push(...f.upcoming);
      // While a transfer is in flight its change is missing from the balance, which would look like a shortfall.
      if (m && !settling && f.short) short.push({ token, ...f.short });
    }
    // Asked together, so they travel in one request.
    const [gas, allowance] = await Promise.all([attempt("reading the BNB balance", () => treasury.gas()), attempt("reading the allowance contract", () => treasury.rules())]);
    const report: Report = { at: this.#now(), live, decisions, concerns: [...new Set(concerns)], short, upcoming, money, ...(gas === undefined ? {} : { gas }), ...(allowance ? { allowance } : {}), ...(free ? {} : { blindSince: s.report?.blindSince ?? this.#now() }) };
    vault.update((st) => {
      // Scrip cannot change the contract, so a change there is the owner's, or someone with the owner's wallet.
      if (allowance && st.report?.allowance) for (const change of differences(st.report.allowance, allowance)) note(st, report.at, change);
      st.report = report;
    });
    return report;
  }

  #decide(s: State, free: Record<Token, bigint> | undefined): Decision[] {
    const afterFee = (t: Token) => (!free || free[t] < s.settings.maxFee ? 0n : free[t] - s.settings.maxFee);
    return decideRound({ ...s, now: this.#now(), spendable: { USDC: afterFee("USDC"), USDT: afterFee("USDT") } }).map((d) => {
      if (d.action !== "pay") return d;
      if (!isPayAddress(d.address)) return { ...d, action: "ask", reasons: ["the Pay Address is not valid"] };
      const hold = this.#holdBack(s, d);
      return hold ? { ...d, action: "wait", reasons: [hold] } : d;
    });
  }

  #holdBack(s: State, d: Decision): string | undefined {
    const failed = s.journal.filter((t) => t.status === "failed" && t.items.some((i) => i.ref === d.ref));
    const last = failed.at(-1);
    if (last && this.#now() - last.createdAt < Math.min(FIRST_RETRY_MS * 2 ** (failed.length - 1), LAST_RETRY_MS)) return "the last attempt failed; trying again later";
    // Approved today means now. Approved days ago, it still goes out at the day's hidden time.
    const at = s.answers[d.ref]?.at;
    const now = d.ownerApproved && (at === undefined || toDay(at) >= d.due);
    if (!now && d.due === toDay(this.#now()) && this.#now() < this.sendTime(d.due)) return "goes out later today";
    return undefined;
  }

  /** A different time each day that nobody outside can predict, and that a restart does not change. */
  sendTime(day: string): number {
    const { sendFrom, sendTo } = this.#x.vault.load().settings;
    const share = createHmac("sha256", this.#x.timingKey).update(day).digest().readUInt32BE(0) / 2 ** 32;
    return Date.parse(`${day}T00:00:00Z`) + (sendFrom + share * (sendTo - sendFrom)) * 3_600_000;
  }

  async #pay(payer: Payer, decisions: Decision[], concerns: string[]): Promise<void> {
    const { journal } = this.#x.vault.load();
    for (const token of TOKENS) {
      const due = decisions.filter((d) => d.action === "pay" && d.token === token);
      // A payment that failed before goes alone, so one bad payee cannot hold up the rest.
      const again = due.filter((d) => journal.some((t) => t.status === "failed" && t.items.some((i) => i.ref === d.ref)));
      const first = due.filter((d) => !again.includes(d));
      const batches: Decision[][] = [];
      for (let i = 0; i < first.length; i += MAX_BATCH) batches.push(first.slice(i, i + MAX_BATCH));
      batches.push(...again.map((d) => [d]));

      for (const batch of batches) {
        const items = batch.map(({ ref, scheduleId, payeeId, address, amount, due, ownerApproved }): Item => ({ ref, scheduleId, payeeId, address, amount, token, due, ownerApproved }));
        try {
          const t = await payer.pay(items);
          if (t.status === "failed") concerns.push(`a ${token} payment was not accepted: ${t.error}`);
        } catch (e) {
          if (e instanceof Busy || e instanceof NotEnough) continue; // the change of a transfer just sent is not back yet
          concerns.push(`a ${token} payment could not be sent: ${e instanceof Error ? e.message.split("\n")[0] : "failed"}`);
        }
      }
    }
  }
}
