// The owner's wallet and the allowance contract, both made up. test/fork.ts does the same with the real contract.

import assert from "node:assert/strict";
import { test } from "node:test";
import { allowanceAbi, differences, isOver, lastDay, span, type ContractChange } from "@scrip/agent/allowance";
import type { Allowance } from "@scrip/agent/records";
import { BNB } from "@scrip/anoma/bnb";
import { decodeFunctionData, encodeErrorResult, encodeFunctionResult, erc20Abi, parseAbi, type Address } from "viem";
import { Demo } from "../src/model/demo.ts";
import { findWallets, OwnerWallet, type Provider, type Step } from "../src/wallet.ts";

const $ = (n: number) => BigInt(n) * 10n ** 18n;
const ME: Address = "0x1111111111111111111111111111111111111111", OTHER: Address = "0x2222222222222222222222222222222222222222", CONTRACT: Address = "0x3333333333333333333333333333333333333333";
const abi = [...allowanceAbi, ...erc20Abi];
const DAY = 86_400;

/** A wallet in front of a made-up contract. */
class FakeWallet implements Provider {
  account: Address = ME;
  chain = "0x1";
  knowsBnb = true;
  rules: Allowance = { owner: ME, agent: OTHER, locked: false, limits: { USDC: { cap: $(100), window: DAY, until: 0 }, USDT: { cap: 0n, window: 0, until: 0 } } };
  held = $(500);
  /** What the contract or the wallet answers instead. */
  refuse: unknown;
  sayNo = false;
  receipt: { status: string } | null = { status: "0x1" };
  asked: string[] = [];
  sent: any[] = [];

  async request({ method, params }: { method: string; params?: any }): Promise<unknown> {
    this.asked.push(method);
    switch (method) {
      case "eth_requestAccounts": return [this.account];
      case "eth_chainId": return this.chain;
      case "wallet_switchEthereumChain":
        if (!this.knowsBnb) throw { code: 4902, message: "Unrecognized chain" };
        return void (this.chain = params[0].chainId);
      case "wallet_addEthereumChain": return void (this.chain = params[0].chainId);
      case "eth_call": return this.#call(params[0]);
      case "eth_sendTransaction":
        if (this.sayNo) throw { code: 4001, message: "User rejected the request." };
        this.sent.push(params[0]);
        this.#apply(params[0].data);
        return `0x${"ab".repeat(32)}`;
      case "eth_getTransactionReceipt": return this.receipt;
    }
    throw new Error(`unexpected ${method}`);
  }
  #call({ to, data, from }: any): unknown {
    const { functionName, args } = decodeFunctionData({ abi, data }) as unknown as { functionName: string; args: any[] };
    const say = (result: any) => encodeFunctionResult({ abi, functionName, result } as any);
    const token = args?.[0] === BNB.tokens.USDC ? "USDC" : "USDT";
    switch (functionName) {
      case "owner": return say(this.rules.owner);
      case "agent": return say(this.rules.agent);
      case "paused": return say(this.rules.locked);
      case "limits": { const l = this.rules.limits[token]; return say([l.cap, l.window, l.until]); }
      case "available": return say(this.rules.locked ? 0n : this.rules.limits[token].cap);
      case "balanceOf": return say(to === BNB.tokens.USDC && args[0] === CONTRACT ? this.held : 0n);
    }
    assert.equal(from, this.account, "tried out as the owner");
    if (this.refuse) throw this.refuse;
    return "0x";
  }
  #apply(data: any): void {
    const { functionName, args } = decodeFunctionData({ abi, data }) as unknown as { functionName: string; args: any[] };
    if (functionName === "setPaused") this.rules = { ...this.rules, locked: args[0] };
    else if (functionName === "setAgent") this.rules = { ...this.rules, agent: args[0] };
    else if (functionName === "setLimit") this.rules = { ...this.rules, limits: { ...this.rules.limits, [args[0] === BNB.tokens.USDC ? "USDC" : "USDT"]: { cap: args[1], window: args[2], until: args[3] } } };
    else if (functionName === "withdraw") { assert.equal(args[1], ME, "only to the owner"); this.held -= args[2]; }
    else throw new Error(functionName);
  }
}
const open = () => {
  const w = new FakeWallet();
  return { w, mine: new OwnerWallet(w, CONTRACT, 1) };
};

test("each change is tried out, signed by the owner on BNB Chain, and read back", async () => {
  const { w, mine } = open();
  const steps: Step[] = [];
  const change = (c: ContractChange) => mine.change(c, (s) => steps.push(s));
  const until = 1_900_000_000;
  const limited = await change({ do: "limit", token: "USDT", limit: { cap: $(50), window: 7 * DAY, until } });
  assert.deepEqual(limited.allowance.limits.USDT, { cap: $(50), window: 7 * DAY, until });
  assert.deepEqual(limited.allowance.limits.USDC, { cap: $(100), window: DAY, until: 0 }, "the other token keeps its limit");
  assert.deepEqual(steps, ["connect", "sign", "wait"]);
  assert.equal((await change({ do: "lock", locked: true })).allowance.locked, true);
  assert.equal((await change({ do: "lock", locked: false })).allowance.locked, false);
  assert.equal((await change({ do: "key", agent: ME })).allowance.agent, ME);
  assert.equal((await change({ do: "take back", token: "USDC", amount: $(200) })).held.USDC, $(300));
  assert.ok(w.sent.every((t) => t.to === CONTRACT && t.from === ME && t.value === "0x0" && t.chainId === "0x38"));
  assert.equal(w.asked.filter((m) => m === "wallet_switchEthereumChain").length, 1, "switched once");
});

test("a wallet that does not know BNB Chain is told about it", async () => {
  const { w, mine } = open();
  w.knowsBnb = false;
  assert.equal((await mine.open()).held.USDC, $(500));
  assert.ok(w.asked.includes("wallet_addEthereumChain"));
});

test("nothing is asked to be signed by the wrong account, or when the contract would refuse", async () => {
  const { w, mine } = open();
  w.account = OTHER;
  await assert.rejects(mine.change({ do: "lock", locked: true }), /belongs to 0x1111.*using 0x2222/);
  w.account = ME;
  w.refuse = { code: 3, message: "execution reverted", data: encodeErrorResult({ abi: allowanceAbi, errorName: "BadExpiry" }) };
  await assert.rejects(mine.change({ do: "limit", token: "USDC", limit: { cap: 1n, window: DAY, until: 5 } }), /refused: that end date has already passed/);
  // Other wallets put the answer deeper, and the tokens answer with a sentence.
  w.refuse = { code: -32603, message: "Internal JSON-RPC error.", data: { originalError: { data: encodeErrorResult({ abi: parseAbi(["error Error(string)"]), errorName: "Error", args: ["BEP20: transfer amount exceeds balance"] }) } } };
  await assert.rejects(mine.change({ do: "take back", token: "USDC", amount: $(9000) }), /not that much in the contract/);
  await assert.rejects(mine.change({ do: "limit", token: "USDC", limit: { cap: 1n, window: 60, until: 0 } }), /1 hour to 31 days/);
  await assert.rejects(mine.change({ do: "take back", token: "USDC", amount: 0n }), /how much/);
  assert.equal(w.sent.length, 0);
});

test("a no in the wallet, a refusal by BNB Chain and a missing fee are told plainly", async () => {
  const { w, mine } = open();
  w.sayNo = true;
  await assert.rejects(mine.change({ do: "lock", locked: true }), /You said no in your wallet, so nothing changed/);
  w.sayNo = false;
  w.receipt = { status: "0x0" };
  await assert.rejects(mine.change({ do: "lock", locked: true }), /refused this change/);
  w.refuse = { code: -32000, message: "insufficient funds for gas * price + value" };
  await assert.rejects(mine.change({ do: "lock", locked: true }), /a little BNB/);
});

test("an address without the contract is noticed", async () => {
  const { w, mine } = open();
  const real = w.request.bind(w);
  w.request = async (a) => (a.method === "eth_call" ? "0x" : real(a));
  await assert.rejects(mine.open(), /no allowance contract/);
});

test("wallets are found in the new way and in the old way", async () => {
  const page = Object.assign(new EventTarget(), {}) as unknown as Window & { ethereum?: Provider };
  assert.deepEqual(await findWallets(page), []);
  const w = new FakeWallet();
  page.ethereum = w;
  assert.deepEqual((await findWallets(page)).map((f) => f.name), ["Your wallet"]);
  const say = (uuid: string, name: string) => page.addEventListener("eip6963:requestProvider", () => page.dispatchEvent(Object.assign(new Event("eip6963:announceProvider"), { detail: { info: { uuid, name }, provider: w } })));
  say("a", "Meta\u202eMask");
  say("b", "Rabby");
  say("a", "MetaMask");
  assert.deepEqual((await findWallets(page)).map((f) => f.name), ["MetaMask", "Rabby"]);
});

test("the contract's rules in words", () => {
  assert.deepEqual([span(3600), span(DAY), span(7 * DAY), span(5400)], ["1 hour", "24 hours", "7 days", "90 minutes"]);
  const until = Date.parse("2027-04-01T00:00:00Z") / 1000;
  assert.equal(lastDay(until), "2027-03-31");
  assert.deepEqual([isOver({ cap: 1n, window: DAY, until }, until * 1000 - 1), isOver({ cap: 1n, window: DAY, until }, until * 1000), isOver({ cap: 1n, window: DAY, until: 0 }, Date.now())], [false, true, false]);
  const was = new FakeWallet().rules;
  assert.deepEqual(differences(was, structuredClone(was)), []);
  assert.deepEqual(differences(was, { owner: OTHER, agent: ME, locked: true, limits: { USDC: { cap: 0n, window: DAY, until: 0 }, USDT: { cap: $(20), window: 7 * DAY, until } } }), [
    "The contract now lets Scrip take no USDC", "The contract now lets Scrip take up to 20 USDT in any 7 days, until 2027-03-31",
    "The contract was locked: Scrip can take nothing from it", "The contract now lets a different key take money", "The contract has a new owner",
  ]);
});

test("the demo's contract follows the same rules", () => {
  const demo = new Demo(Date.parse("2027-01-04T10:00:00Z"));
  const money = () => demo.view().money.USDC!;
  assert.ok(money().drawable > 0n && money().drawable <= money().contract);
  assert.deepEqual(demo.view().concerns, []);
  demo.change({ do: "lock", locked: true });
  assert.equal(money().drawable, 0n);
  const before = money().contract;
  for (let i = 0; i < 6; i++) demo.nextDay();
  assert.equal(money().contract, before, "locked: nothing leaves the contract");
  assert.match(demo.view().concerns.join(), /allowance does not cover/);
  demo.change({ do: "lock", locked: false });
  assert.ok(money().contract < before, "unlocked: it catches up");
  assert.throws(() => demo.change({ do: "take back", token: "USDC", amount: money().contract + 1n }), /not that much/);
  demo.change({ do: "take back", token: "USDC", amount: money().contract });
  assert.deepEqual([money().contract, money().drawable], [0n, 0n]);
  assert.match(demo.view().history[0]!.what, /unlocked|lets Scrip|Paid|Moved/);
});
