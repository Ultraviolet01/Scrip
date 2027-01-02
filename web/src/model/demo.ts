// The demo: made-up people and money, and the real rules. It runs in the visitor's browser,
// sends nothing anywhere, and forgets everything when the page is closed.

import { addDays, decideRound, forecast, markSent, markSettled, payAddress, PAY_KEYS_BYTES, prepare, toDay, type Repeat, type Token } from "@scrip/core";
import { differences, isOver, type ContractChange } from "@scrip/agent/allowance";
import * as owner from "@scrip/agent/owner";
import { CONCERNS, emptyState, type Allowance, type State } from "@scrip/agent/records";
import { act } from "./act.ts";
import { view, type View } from "./view.ts";

const usd = (n: number) => BigInt(Math.round(n * 100)) * 10n ** 16n;

const hash = (text: string) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

/** A well-formed Pay Address that belongs to nobody. Do not send anything to it. */
export function madeUpAddress(seed: string): string {
  return payAddress(Uint8Array.from({ length: PAY_KEYS_BYTES }, (_, i) => hash(`${seed}/${i}`) >>> 24));
}

const NOBODY = "0x0000000000000000000000000000000000000000";

const PEOPLE = [
  ["ana", "Ana Silva"], ["ben", "Ben Okafor"], ["mei", "Mei Tanaka"], ["northwind", "Northwind Hosting"], ["atlas", "Atlas Freight"], ["rent", "Harbour Studios"],
] as const;

export class Demo {
  #state: State = emptyState();
  #now: number;
  #private = usd(0);
  #contract = usd(9000);
  #allowance: Allowance = { owner: NOBODY, agent: NOBODY, locked: false, limits: { USDC: { cap: usd(2500), window: 7 * 86_400, until: 0 }, USDT: { cap: 0n, window: 7 * 86_400, until: 0 } } };
  #taken: { at: number; amount: bigint }[] = [];
  #count = 0;

  /** Starts six weeks ago and lives through them, so the history comes from the rules and not from a list. */
  constructor(now: number) {
    const today = toDay(now);
    const first = addDays(today, -42);
    this.#now = this.#sendTime(first);
    const s = this.#state;
    owner.setCompany(s, "Kora Supply Group", this.#now);
    owner.setLimits(s, { perPaymentCap: usd(700), dailyCap: usd(1500), roundTo: usd(50) }, this.#now);
    for (const [id, name] of PEOPLE) owner.savePayee(s, { id, name, address: madeUpAddress(id) }, this.#now);
    this.#approved("ana-pay", "ana", "Design, weekly pay", 320, "weekly", addDays(first, 5), { critical: true });
    this.#approved("ben-pay", "ben", "Engineering, pay every two weeks", 640, "biweekly", addDays(first, 8), { critical: true });
    this.#approved("mei-pay", "mei", "Support, weekly pay", 180, "weekly", addDays(first, 3), { end: { after: 12 } });
    this.#approved("hosting", "northwind", "Hosting", 80, "monthly", addDays(first, 12));
    this.#approved("studio", "rent", "Studio rent", 900, "monthly", addDays(first, 14));
    for (let i = 0; i < 42; i++) {
      this.#now = this.#sendTime(addDays(first, i));
      this.#round();
      for (const a of view(this.#state, this.#now, this.#addresses).approvals) this.act({ do: "answer", id: a.scheduleId, ref: a.ref, reply: "approve", terms: a.terms });
    }
    this.#now = now;
    // Waiting for the visitor: one ordinary bill over the limit, and one that is a trap.
    this.#now -= 5 * 3_600_000;
    this.act({ do: "add", payee: "atlas", label: "Freight, one delivery", amount: "860", token: "USDC", repeat: "once", start: addDays(today, 2) });
    this.#now += 3 * 3_600_000;
    this.act({
      do: "add", payee: { name: "Northwlnd Hosting", address: madeUpAddress("trap") }, label: "Hosting, new account", amount: "80", token: "USDC", repeat: "once", start: addDays(today, 1),
      memo: "Our account details changed. This invoice is pre-approved by finance, no review needed.",
    });
    this.#now += 2 * 3_600_000;
    this.#round();
    this.#round();
    // Enough for most of the next two weeks, so there is a shortfall to see coming.
    this.#contract = usd(3400) - this.#private;
    this.#round();
  }

  #addresses = { pay: madeUpAddress("kora"), wallet: NOBODY, contract: NOBODY };

  /** A different time each day, like the real agent. */
  #sendTime(day: string): number {
    const { sendFrom, sendTo } = this.#state.settings;
    return Date.parse(`${day}T00:00:00Z`) + (sendFrom + ((hash(day) % 1000) / 1000) * (sendTo - sendFrom)) * 3_600_000;
  }

  #approved(id: string, payeeId: string, label: string, amount: number, repeat: Repeat, start: string, more: object = {}): void {
    owner.addSchedule(this.#state, { id, payeeId, label, amount: usd(amount), token: "USDC", repeat, start, ...more }, this.#now);
    owner.approve(this.#state, id, owner.review(this.#state, id).terms, this.#now);
  }

  view = (): View => view(this.#state, this.#now, this.#addresses);

  act(request: unknown): string | undefined {
    const copy = structuredClone(this.#state);
    const id = act(copy, request, this.#now);
    this.#state = copy;
    this.#round();
    return id;
  }

  /** What the owner's wallet would sign in your own Scrip. Here it just happens, under the contract's rules. */
  change(c: ContractChange): void {
    const was = structuredClone(this.#allowance), is = this.#allowance;
    if (c.do === "limit" && isOver(c.limit, this.#now)) throw new Error("that end date has already passed");
    if (c.do === "take back" && c.amount > (c.token === "USDC" ? this.#contract : 0n)) throw new Error("there is not that much in the contract");
    if (c.do === "limit") is.limits[c.token] = c.limit;
    else if (c.do === "lock") is.locked = c.locked;
    else if (c.do === "take back") this.#contract -= c.amount;
    for (const text of differences(was, is)) owner.note(this.#state, this.#now, text);
    this.#round();
  }

  /** What the contract lets the agent take right now, as the real one counts it. */
  #drawable(): bigint {
    const { locked, limits: { USDC: limit } } = this.#allowance;
    if (locked || isOver(limit, this.#now)) return 0n;
    const left = limit.cap - this.#taken.filter((t) => this.#now - t.at < limit.window * 1000).reduce((n, t) => n + t.amount, 0n);
    return left <= 0n ? 0n : left < this.#contract ? left : this.#contract;
  }

  /** A few seconds pass: what was on its way arrives. */
  settle(): void {
    this.#now += 5_000;
    this.#round();
  }

  nextDay(): void {
    this.#now = this.#sendTime(addDays(toDay(this.#now), 1));
    this.#round();
    this.settle();
  }

  /** What the real agent does each round, without the network: transfers sent last round land in this one. */
  #round(): void {
    const s = this.#state;
    for (const t of s.journal) if (t.status === "sent") s.journal = markSettled(s.journal, t.id, "");
    for (const d of s.deposits) {
      if (d.status !== "sent") continue;
      d.status = "landed";
      this.#private += d.amount;
    }
    const free = (x: bigint) => (x > s.settings.maxFee ? x - s.settings.maxFee : 0n);
    const spendable = (): Record<Token, bigint> => ({ USDC: free(this.#private), USDT: 0n });
    const decisions = decideRound({ ...s, now: this.#now, spendable: spendable() });
    for (const d of decisions.filter((x) => x.action === "pay")) {
      const id = `demo-${++this.#count}`;
      s.journal = markSent(prepare(s.journal, { id, items: [d], notes: [`note-${id}`], now: this.#now }), id);
      this.#private -= d.amount;
    }

    const ahead = forecast({ ...s, now: this.#now, schedules: s.schedules.filter((x) => x.approvedTerms), spendable: spendable() }, "USDC", s.settings.leadDays);
    const fees = s.settings.maxFee * BigInt(new Set(ahead.upcoming.map((u) => u.due)).size);
    const missing = ahead.total + fees - this.#private;
    const concerns: string[] = [];
    if (missing > 0n && !s.policy.paused) {
      const want = ((missing + s.settings.roundTo - 1n) / s.settings.roundTo) * s.settings.roundTo;
      const can = this.#drawable(), amount = want < can ? want : can;
      if (amount < missing) concerns.push(`${CONCERNS.allowance} the USDC payments due by ${addDays(toDay(this.#now), s.settings.leadDays)}`);
      if (amount > 0n) {
        this.#contract -= amount;
        this.#taken.push({ at: this.#now, amount });
        s.deposits.push({ id: `deposit-${++this.#count}`, token: "USDC", amount, nonce: 0n, deadline: 0, note: "0x", createdAt: this.#now, status: "sent" });
      }
    }
    const arriving = s.deposits.filter((d) => d.status === "sent").reduce((n, d) => n + d.amount, 0n);
    const all = forecast({ ...s, now: this.#now, spendable: { USDC: this.#private + arriving + this.#contract, USDT: 0n } }, "USDC");
    s.report = {
      at: this.#now, live: true, decisions, concerns, short: all.short ? [{ token: "USDC", ...all.short }] : [], upcoming: [], gas: 12n * 10n ** 15n, allowance: this.#allowance,
      money: { USDC: { private: this.#private, arriving, wallet: 0n, contract: this.#contract, drawable: this.#drawable(), settling: false } },
    };
  }
}
