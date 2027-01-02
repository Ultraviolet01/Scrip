// A complete agent on a made-up AnomaPay and BNB Chain, shared by the tests.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before } from "node:test";
import { extractUserPublicKeys } from "@anomaorg/anoma-app-sdk";
import { type Repeat, type Token } from "@scrip/core";
import { Backend, Indexer, Wallet } from "@scrip/anoma";
import { Fake, newWallet } from "../../anoma/test/fake.ts";
import { Agent, deriveKeys, type Treasury } from "../src/index.ts";
import { openFile } from "../src/file.ts";
import * as owner from "../src/owner.ts";

export const $ = (n: number) => BigInt(Math.round(n * 1000)) * 10n ** 15n;
export const HOUR = 3_600_000, DAY = 24 * HOUR;
export const at = (day: string, hour = 20) => Date.parse(`${day}T00:00:00Z`) + hour * HOUR;
export const dir = mkdtempSync(join(tmpdir(), "scrip-"));
export let fake: Fake, ana: Wallet, ben: Wallet;
let files = 0;

before(async () => {
  fake = await Fake.start();
  [ana, ben] = [await newWallet(), await newWallet()];
});
after(() => {
  fake.stop();
  rmSync(dir, { recursive: true });
});
afterEach(() => Object.assign(fake, { mode: "ok", settings: {}, indexerStatus: 200, indexerLag: 0, history: true, held: [], onDeposit: () => true }));

/** The public side, with the same rules as the real contracts. */
export class FakeTreasury implements Treasury {
  contract: Record<Token, bigint> = { USDC: $(100_000), USDT: $(100_000) };
  purse: Record<Token, bigint> = { USDC: 0n, USDT: 0n };
  cap = $(1000);
  window = 7 * DAY;
  draws: { token: Token; amount: bigint; at: number }[] = [];
  deposits: bigint[] = [];
  used = new Set<bigint>();
  approved = false;
  waiting = false;
  /** BNB Chain does not answer. */
  down = false;
  now: () => number;
  constructor(now: () => number) {
    this.now = now;
  }
  async available(t: Token) {
    this.#reach();
    const left = this.cap - this.draws.filter((d) => d.token === t && this.now() - d.at < this.window).reduce((s, d) => s + d.amount, 0n);
    return left < this.contract[t] ? left : this.contract[t];
  }
  #reach() {
    if (this.down) throw new Error("BNB Chain: no answer");
  }
  locked = false;
  rules = async () => {
    this.#reach();
    const limit = { cap: this.cap, window: this.window / 1000, until: 0 };
    return { owner: "0x1111111111111111111111111111111111111111", agent: "0x2222222222222222222222222222222222222222", locked: this.locked, limits: { USDC: limit, USDT: limit } };
  };
  held = async (t: Token) => (this.#reach(), this.contract[t]);
  wallet = async (t: Token) => (this.#reach(), this.purse[t]);
  bnb = 10n ** 18n;
  gas = async () => (this.#reach(), this.bnb);
  busy = async () => (this.#reach(), this.waiting);
  async draw(token: Token, amount: bigint) {
    if (amount > (await this.available(token))) throw new Error("OverLimit");
    if (!this.bnb) throw new Error("insufficient funds for gas");
    this.draws.push({ token, amount, at: this.now() });
    this.contract[token] -= amount;
    this.purse[token] += amount;
  }
  allowPermit2 = async () => void (this.approved = true);
  permit = async (nonce: bigint) => (this.#reach(), { used: this.used.has(nonce), asOf: Math.floor(this.now() / 1000) });
  onDeposit = (p: { nonce: bigint; amount: bigint; deadline: number; token: string }) => {
    const token: Token = p.token.toLowerCase().startsWith("0x8ac7") ? "USDC" : "USDT";
    if (!this.approved || this.used.has(p.nonce) || p.deadline * 1000 < this.now() || this.purse[token] < p.amount) return false;
    this.used.add(p.nonce);
    this.purse[token] -= p.amount;
    this.deposits.push(p.amount);
    return true;
  };
}

export async function setup(start = "2027-01-08", on = fake) {
  const clock = { now: at(start) };
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  const keys = deriveKeys(secret);
  const wallet = await Wallet.open(keys.keyring());
  const path = join(dir, `${++files}.db`);
  const vault = openFile(path, keys.state);
  const treasury = new FakeTreasury(() => clock.now);
  on.onDeposit = treasury.onDeposit;
  const indexer = new Indexer({ url: on.url });
  const agent = new Agent({ vault, wallet, treasury, indexer, backend: new Backend({ url: on.url }), chain: on, account: keys.account, timingKey: keys.timing, now: () => clock.now });
  vault.update((s) => {
    owner.setLimits(s, { perPaymentCap: $(500), dailyCap: $(1000) });
    owner.savePayee(s, { id: "ana", name: "Ana Silva", address: ana.payAddress });
    owner.savePayee(s, { id: "ben", name: "Ben Okafor", address: ben.payAddress });
  });
  const add = (id: string, payeeId: string, amount: number, repeat: Repeat, start: string, more: object = {}) =>
    vault.update((s) => {
      owner.addSchedule(s, { id, payeeId, label: id, amount: $(amount), token: "USDC", repeat, start, ...more });
      owner.approve(s, id, owner.review(s, id).terms, clock.now);
    });
  const held = async (w: Wallet) => (await w.notes(indexer)).reduce((s, n) => s + n.quantity, 0n);
  const gained = async () => [(await held(ana)) - base[0]!, (await held(ben)) - base[1]!];
  const base = [await held(ana), await held(ben)];
  await wallet.notes(indexer);
  const live = async (steps = 1, ms = HOUR / 6) => {
    let r = await agent.round({ live: true });
    for (let i = 1; i < steps; i++) { clock.now += ms; r = await agent.round({ live: true }); }
    return r;
  };
  return { clock, secret, keys, path, wallet, vault, treasury, agent, add, gained, live, fund: (n: number) => on.fund(extractUserPublicKeys(wallet.keyring), "USDC", $(n)) };
}
