// The owner's own browser wallet, such as MetaMask or Rabby. It is the only thing that can change
// the allowance contract: this page prepares a change, the wallet shows it, and the owner signs.
// Everything goes through the wallet, so nothing is loaded from or sent to another site by this page.

import { allowanceAbi, changeData, refusal, sameAddress, type ContractChange } from "@scrip/agent/allowance";
import type { Allowance, AllowanceLimit } from "@scrip/agent/records";
import { BNB } from "@scrip/anoma/bnb";
import { clean, type Token } from "@scrip/core";
import { decodeFunctionResult, encodeFunctionData, erc20Abi, isAddressEqual, isHex, type Address, type Hex } from "viem";

/** What every browser wallet offers a page (EIP-1193). */
export interface Provider {
  request(ask: { method: string; params?: unknown }): Promise<unknown>;
}
export interface Found {
  name: string;
  provider: Provider;
}

/** What the contract says and holds, read through the owner's wallet. */
export interface ContractNow {
  at: number;
  allowance: Allowance;
  held: Record<Token, bigint>;
  available: Record<Token, bigint>;
}

export type Step = "connect" | "sign" | "wait";

const BNB_CHAIN = "0x38";
const TOKENS = ["USDC", "USDT"] as const;
const LOOK_MS = 1500, GIVE_UP_MS = 180_000;
/** How long the wallet's own node may lag behind what it just confirmed. */
const CATCH_UP = 6;

/** Wallets introduce themselves when asked (EIP-6963). Older ones are only a name on the window. */
export async function findWallets(page: Window = window): Promise<Found[]> {
  const found = new Map<string, Found>();
  const hear = (e: Event) => {
    const { info, provider } = (e as CustomEvent<{ info?: { uuid?: string; name?: string }; provider?: Provider }>).detail ?? {};
    if (info?.uuid && typeof provider?.request === "function") found.set(info.uuid, { name: clean(String(info.name ?? "")).slice(0, 30) || "Your wallet", provider });
  };
  page.addEventListener("eip6963:announceProvider", hear);
  page.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((r) => setTimeout(r, 120));
  page.removeEventListener("eip6963:announceProvider", hear);
  const old = (page as { ethereum?: Provider }).ethereum;
  return found.size || typeof old?.request !== "function" ? [...found.values()] : [{ name: "Your wallet", provider: old }];
}

/** Somewhere inside a wallet's error is what the contract answered. Each wallet puts it in another place. */
function answerIn(e: unknown, depth = 0): Hex | undefined {
  if (isHex(e) && e.length >= 10 && e.length % 2 === 0) return e;
  if (!e || typeof e !== "object" || depth > 4) return undefined;
  for (const key of ["data", "error", "cause", "originalError", "info"]) {
    const found = answerIn((e as Record<string, unknown>)[key], depth + 1);
    if (found) return found;
  }
  return undefined;
}

export class WalletError extends Error {}

function explain(e: unknown): WalletError {
  if (e instanceof WalletError) return e;
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  const words = typeof message === "string" ? message : "";
  if (code === 4001 || /user (rejected|denied|cancel)/i.test(words)) return new WalletError("You said no in your wallet, so nothing changed.");
  if (code === -32002) return new WalletError("Your wallet already has a question open. Answer it there first.");
  const no = answerIn(e), why = no && refusal(no);
  if (why) return new WalletError(`The contract refused: ${why}.`);
  if (/insufficient funds/i.test(words)) return new WalletError("Your wallet needs a little BNB for the network fee.");
  return new WalletError(`Your wallet could not do that${words ? `: ${clean(words).slice(0, 140)}` : ""}.`);
}

export class OwnerWallet {
  readonly #wallet: Provider;
  readonly #contract: Address;
  readonly #waitMs: number;
  constructor(wallet: Provider, contract: string, waitMs = LOOK_MS) {
    this.#wallet = wallet;
    this.#contract = contract as Address;
    this.#waitMs = waitMs;
  }

  #ask = async (method: string, ...params: unknown[]): Promise<unknown> => this.#wallet.request({ method, params });

  /** The account chosen in the wallet, once it is on BNB Chain. */
  async #account(): Promise<Address> {
    const [account] = ((await this.#ask("eth_requestAccounts")) ?? []) as Address[];
    if (!account) throw new WalletError("Your wallet did not share an account.");
    if (BigInt((await this.#ask("eth_chainId")) as string) !== BigInt(BNB_CHAIN)) {
      try {
        await this.#ask("wallet_switchEthereumChain", { chainId: BNB_CHAIN });
      } catch (e) {
        // 4902: the wallet does not know BNB Chain yet.
        if ((e as { code?: unknown })?.code !== 4902) throw e;
        await this.#ask("wallet_addEthereumChain", {
          chainId: BNB_CHAIN, chainName: "BNB Smart Chain", nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 }, rpcUrls: ["https://bsc-dataseed.bnbchain.org"], blockExplorerUrls: ["https://bscscan.com"],
        });
      }
      if (BigInt((await this.#ask("eth_chainId")) as string) !== BigInt(BNB_CHAIN)) throw new WalletError("Switch your wallet to BNB Chain and try again.");
    }
    return account;
  }

  async #read(to: Address, abi: any, functionName: string, args: readonly unknown[] = []): Promise<any> {
    const data = (await this.#ask("eth_call", { to, data: encodeFunctionData({ abi, functionName, args }) }, "latest")) as Hex;
    if (data === "0x") throw new WalletError("There is no allowance contract at this address on BNB Chain.");
    return decodeFunctionResult({ abi, functionName, data });
  }

  async #now(): Promise<ContractNow> {
    const ask = (name: string, ...args: unknown[]) => this.#read(this.#contract, allowanceAbi, name, args);
    const each = async <T>(get: (token: Address) => Promise<T>): Promise<Record<Token, T>> => {
      const [USDC, USDT] = await Promise.all(TOKENS.map((t) => get(BNB.tokens[t])));
      return { USDC: USDC!, USDT: USDT! };
    };
    const [owner, agent, locked] = await Promise.all([ask("owner"), ask("agent"), ask("paused")]);
    const [limits, held, available] = await Promise.all([
      each(async (t): Promise<AllowanceLimit> => {
        const [cap, window, until] = await ask("limits", t);
        return { cap, window, until };
      }),
      each<bigint>((t) => this.#read(t, erc20Abi, "balanceOf", [this.#contract])),
      each<bigint>((t) => ask("available", t)),
    ]);
    return { at: Date.now(), allowance: { owner, agent, locked, limits }, held, available };
  }

  /** What the contract says right now. Asks for the account first, so only its owner goes on. */
  async open(step: (s: Step) => void = () => {}): Promise<ContractNow> {
    try {
      step("connect");
      await this.#owner();
      return await this.#now();
    } catch (e) {
      throw explain(e);
    }
  }

  async #owner(): Promise<Address> {
    const account = await this.#account(), owner: Address = await this.#read(this.#contract, allowanceAbi, "owner");
    if (!isAddressEqual(account, owner)) throw new WalletError(`This contract belongs to ${owner}, and your wallet is using ${account}. Choose the other account in your wallet and try again.`);
    return owner;
  }

  /** Asks the owner to sign one change, waits for BNB Chain, and returns what the contract says after it. */
  async change(c: ContractChange, step: (s: Step) => void = () => {}): Promise<ContractNow> {
    try {
      step("connect");
      const owner = await this.#owner();
      const tx = { from: owner, to: this.#contract, data: changeData(c, owner), value: "0x0" };
      // Tried out first, so a change that the contract would refuse costs no fee.
      await this.#ask("eth_call", tx, "latest");
      step("sign");
      const hash = await this.#ask("eth_sendTransaction", { ...tx, chainId: BNB_CHAIN });
      step("wait");
      await this.#confirmed(hash as Hex);
      let now = await this.#now();
      for (let i = 0; i < CATCH_UP && !shows(now, c); i++) {
        await new Promise((r) => setTimeout(r, this.#waitMs));
        now = await this.#now();
      }
      return now;
    } catch (e) {
      throw explain(e);
    }
  }

  async #confirmed(hash: Hex): Promise<void> {
    for (let waited = 0; waited < GIVE_UP_MS; waited += this.#waitMs) {
      const receipt = (await this.#ask("eth_getTransactionReceipt", hash).catch(() => null)) as { status?: string } | null;
      if (receipt?.status) {
        if (BigInt(receipt.status) === 1n) return;
        throw new WalletError("BNB Chain refused this change, so nothing changed.");
      }
      await new Promise((r) => setTimeout(r, this.#waitMs));
    }
    throw new WalletError("BNB Chain has not confirmed this yet. Look in your wallet before you try again: it may still go through.");
  }
}

/** Whether the contract already says what was asked. */
function shows({ allowance: a }: ContractNow, c: ContractChange): boolean {
  switch (c.do) {
    case "limit": return (["cap", "window", "until"] as const).every((k) => a.limits[c.token][k] === c.limit[k]);
    case "lock": return a.locked === c.locked;
    case "key": return sameAddress(a.agent, c.agent);
    case "take back": return true;
  }
}
