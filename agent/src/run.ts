// The agent put together from its settings, the same on a computer and in a cloud.

import { Backend, BnbChain, Indexer, Wallet, type Service } from "@scrip/anoma";
import { isAddress, type Address } from "viem";
import { openAlerts } from "./alerts.ts";
import type { Keys } from "./keys.ts";
import type { Report, State } from "./records.ts";
import { Agent } from "./round.ts";
import type { Vault } from "./state.ts";
import { tell } from "./telegram.ts";
import { BnbTreasury } from "./treasury.ts";

/** Reads one setting by name. */
export type Env = (name: string) => string | undefined;

export function need(env: Env, name: string): string {
  const value = env(name);
  if (!value) throw new Error(`set ${name} first`);
  return value;
}

export function allowanceOf(env: Env): Address | undefined {
  const address = env("SCRIP_ALLOWANCE");
  if (address && !isAddress(address)) throw new Error("SCRIP_ALLOWANCE is not an address");
  return address ? (address as Address) : undefined;
}

/** How long to rest after a round. Money on its way is looked at sooner. */
export const restMs = (s: State): number => ([...s.journal, ...s.deposits].some((t) => t.status === "sent") ? 60_000 : 5 * 60_000);

/** One round and its alerts. Logs may be kept by whoever hosts this, so they hold counts only. */
export async function openAgent(vault: Vault, keys: Keys, env: Env, log: (line: string) => void = console.log): Promise<(live: boolean) => Promise<Report>> {
  const rpc = need(env, "BSC_RPC_URL"), allowance = allowanceOf(env), given = env("ANOMA_HEADERS");
  const headers = given ? (JSON.parse(given) as Record<string, string>) : undefined;
  const service = (name: string): Service => ({ url: need(env, name), ...(headers ? { headers } : {}) });
  const agent = new Agent({
    vault,
    wallet: await Wallet.open(keys.keyring()),
    backend: new Backend(service("ANOMA_BACKEND_URL")),
    indexer: new Indexer(service("ANOMA_INDEXER_URL")),
    chain: new BnbChain(rpc),
    treasury: new BnbTreasury(rpc, keys.account, allowance),
    account: keys.account,
    timingKey: keys.timing,
  });
  return async (live) => {
    const r = await agent.round({ live });
    const count = (action: string) => r.decisions.filter((d) => d.action === action).length;
    log(`${new Date(r.at).toISOString()} ${live ? "live" : "preview"}: ${count("pay")} to pay, ${count("ask")} to ask you, ${r.concerns.length} notes`);
    const now = Date.now(), failed = live && (await tell(vault, openAlerts(vault.load(), now), now));
    if (failed) log(`an alert did not reach you: ${failed}`);
    return r;
  };
}
