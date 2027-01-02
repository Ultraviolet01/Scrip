// The public side on BNB Chain: drawing the allowance and letting Permit2 move it.
// Each call here that changes something costs BNB for gas.

import { createPublicClient, createWalletClient, erc20Abi, maxUint256, parseAbi, type Address, type LocalAccount, type PublicClient, type Transport, type WalletClient } from "viem";
import { bsc } from "viem/chains";
import { BNB, node } from "@scrip/anoma";
import type { Token } from "@scrip/core";
import { allowanceAbi } from "./allowance.ts";
import type { Allowance, AllowanceLimit } from "./records.ts";

const permit2Abi = parseAbi(["function nonceBitmap(address owner, uint256 word) view returns (uint256)"]);

/** Enough for a few dozen transactions. */
export const LOW_GAS = 2n * 10n ** 14n;

export interface Treasury {
  /** What the agent may draw right now. */
  available(token: Token): Promise<bigint>;
  /** Everything in the allowance contract, whether or not the limit allows it today. */
  held(token: Token): Promise<bigint>;
  /** What the contract's owner has set. Nothing without a contract. */
  rules(): Promise<Allowance | undefined>;
  /** Public money in the agent's own wallet. */
  wallet(token: Token): Promise<bigint>;
  gas(): Promise<bigint>;
  /** Whether an earlier transaction of ours is still waiting. */
  busy(): Promise<boolean>;
  /** Moves money from the contract to the agent's wallet. Returns once it is there. */
  draw(token: Token, amount: bigint): Promise<void>;
  /** Lets Permit2 move this token, if it cannot yet. Each move still needs the agent's signature. */
  allowPermit2(token: Token, amount: bigint): Promise<void>;
  /** Whether a permit was used, and the time of the final block that says so, in seconds. */
  permit(nonce: bigint): Promise<{ used: boolean; asOf: number }>;
}

export class BnbTreasury implements Treasury {
  readonly #read: PublicClient;
  readonly #write: WalletClient<Transport, typeof bsc, LocalAccount>;
  readonly #allowance: Address | undefined;
  readonly #me: Address;

  /** Without an allowance contract, the agent uses only what is in its own wallet. */
  constructor(rpcUrl: string, account: LocalAccount, allowance?: Address) {
    this.#read = createPublicClient({ chain: bsc, transport: node(rpcUrl), pollingInterval: 3_000 }) as PublicClient;
    this.#write = createWalletClient({ chain: bsc, transport: node(rpcUrl), pollingInterval: 3_000, account });
    this.#allowance = allowance;
    this.#me = account.address;
  }

  async available(token: Token): Promise<bigint> {
    if (!this.#allowance) return 0n;
    const ask = { address: this.#allowance, abi: allowanceAbi } as const;
    const [left, agent] = await Promise.all([
      this.#read.readContract({ ...ask, functionName: "available", args: [BNB.tokens[token]] }),
      this.#read.readContract({ ...ask, functionName: "agent" }),
    ]);
    return agent === this.#me ? left : 0n;
  }

  async rules(): Promise<Allowance | undefined> {
    if (!this.#allowance) return undefined;
    const ask = { address: this.#allowance, abi: allowanceAbi } as const;
    const limit = async (token: Token): Promise<AllowanceLimit> => {
      const [cap, window, until] = await this.#read.readContract({ ...ask, functionName: "limits", args: [BNB.tokens[token]] });
      return { cap, window, until };
    };
    const [owner, agent, locked, USDC, USDT] = await Promise.all([
      this.#read.readContract({ ...ask, functionName: "owner" }), this.#read.readContract({ ...ask, functionName: "agent" }), this.#read.readContract({ ...ask, functionName: "paused" }), limit("USDC"), limit("USDT"),
    ]);
    return { owner, agent, locked, limits: { USDC, USDT } };
  }

  #balance = (token: Token, of: Address) => this.#read.readContract({ address: BNB.tokens[token], abi: erc20Abi, functionName: "balanceOf", args: [of] });
  held = async (token: Token): Promise<bigint> => (this.#allowance ? this.#balance(token, this.#allowance) : 0n);
  wallet = (token: Token): Promise<bigint> => this.#balance(token, this.#me);
  gas = (): Promise<bigint> => this.#read.getBalance({ address: this.#me });

  async busy(): Promise<boolean> {
    const count = (blockTag: "latest" | "pending") => this.#read.getTransactionCount({ address: this.#me, blockTag });
    const [done, all] = await Promise.all([count("latest"), count("pending")]);
    return all > done;
  }

  async draw(token: Token, amount: bigint): Promise<void> {
    if (!this.#allowance) throw new Error("there is no allowance contract to draw from");
    const { request } = await this.#read.simulateContract({ account: this.#write.account, address: this.#allowance, abi: allowanceAbi, functionName: "draw", args: [BNB.tokens[token], amount] });
    await this.#mined(await this.#write.writeContract(request));
  }

  async allowPermit2(token: Token, amount: bigint): Promise<void> {
    const ask = { address: BNB.tokens[token], abi: erc20Abi } as const;
    if ((await this.#read.readContract({ ...ask, functionName: "allowance", args: [this.#me, BNB.permit2] })) >= amount) return;
    const { request } = await this.#read.simulateContract({ ...ask, account: this.#write.account, functionName: "approve", args: [BNB.permit2, maxUint256] });
    await this.#mined(await this.#write.writeContract(request));
  }

  async permit(nonce: bigint): Promise<{ used: boolean; asOf: number }> {
    const block = await this.#read.getBlock({ blockTag: "finalized" });
    const word = await this.#read.readContract({ address: BNB.permit2, abi: permit2Abi, functionName: "nonceBitmap", args: [this.#me, nonce >> 8n], blockNumber: block.number });
    return { used: ((word >> (nonce & 255n)) & 1n) === 1n, asOf: Number(block.timestamp) };
  }

  async #mined(hash: `0x${string}`): Promise<void> {
    const receipt = await this.#read.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (receipt.status !== "success") throw new Error("a BNB Chain transaction was refused");
  }
}
