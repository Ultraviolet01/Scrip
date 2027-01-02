// The owner's controls against Scrip's real contract and the real USDC, on a local copy of BNB
// mainnet. Sends nothing to the network: npm run test:fork -w web

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { allowanceAbi } from "@scrip/agent/allowance";
import { BNB } from "@scrip/anoma/bnb";
import { erc20Abi, type Address } from "viem";
import { $, OWNER, startCopy } from "../../agent/test/anvil.ts";
import { OwnerWallet, type Provider } from "../src/wallet.ts";

const AGENT: Address = "0x2222222222222222222222222222222222222222", OTHER: Address = "0x3333333333333333333333333333333333333333";
let copy: Awaited<ReturnType<typeof startCopy>>, account = OWNER;

before(async () => void (copy = await startCopy(AGENT, 8900 + (process.pid % 90), [AGENT, OTHER])));
after(() => copy?.stop());

/** A wallet whose owner always says yes, in front of the copy. */
const wallet: Provider = {
  request: async ({ method, params }) => {
    if (method === "eth_requestAccounts") return [account];
    const res = await fetch(copy.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const { result, error } = (await res.json()) as { result: unknown; error?: object };
    if (error) throw error;
    return result;
  },
};

test("the owner changes the limit, locks, takes money back and replaces the key", async () => {
  const mine = new OwnerWallet(wallet, copy.allowance, 200);
  const first = await mine.open();
  assert.deepEqual([first.allowance.owner, first.allowance.agent, first.held.USDC, first.available.USDC], [OWNER, AGENT, $(500), $(200)]);

  const until = Number((await copy.node.getBlock()).timestamp) + 40 * 86_400;
  const limited = await mine.change({ do: "limit", token: "USDC", limit: { cap: $(320), window: 7 * 86_400, until } });
  assert.deepEqual([limited.allowance.limits.USDC, limited.available.USDC], [{ cap: $(320), window: 7 * 86_400, until }, $(320)]);

  const draw = (amount: bigint) => copy.node.simulateContract({ account: AGENT, address: copy.allowance, abi: allowanceAbi, functionName: "draw", args: [BNB.tokens.USDC, amount] });
  await draw($(320));
  assert.equal((await mine.change({ do: "lock", locked: true })).available.USDC, 0n);
  await assert.rejects(draw($(1)), /IsPaused/);
  await mine.change({ do: "lock", locked: false });

  const has = () => copy.node.readContract({ address: BNB.tokens.USDC, abi: erc20Abi, functionName: "balanceOf", args: [OWNER] });
  const before = await has();
  assert.equal((await mine.change({ do: "take back", token: "USDC", amount: $(450) })).held.USDC, $(50));
  assert.equal(await has(), before + $(450), "back in the owner's own wallet");

  await mine.change({ do: "key", agent: OTHER });
  await assert.rejects(draw($(1)), /NotAgent/);
});

test("the real contract's refusals come out in plain words", async () => {
  const mine = new OwnerWallet(wallet, copy.allowance, 200);
  await assert.rejects(mine.change({ do: "take back", token: "USDC", amount: $(51) }), /not that much in the contract/);
  await assert.rejects(mine.change({ do: "limit", token: "USDC", limit: { cap: 1n, window: 86_400, until: 1_700_000_000 } }), /already passed/);
  await assert.rejects(mine.change({ do: "key", agent: OWNER }), /Scrip's own wallet owns this contract/);
  account = OTHER;
  await assert.rejects(mine.change({ do: "lock", locked: true }), /belongs to/);
  account = OWNER;
  await assert.rejects(new OwnerWallet(wallet, BNB.tokens.USDC, 200).open(), /could not|refused|no allowance contract/);
});
