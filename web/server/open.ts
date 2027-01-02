// The dashboard put together from its settings, the same on a computer and in a cloud.

import type { Server } from "node:http";
import { Wallet } from "@scrip/anoma";
import { allowanceOf, need, type Env, type Keys, type Vault } from "@scrip/agent";
import { createApp } from "./app.ts";
import type { AlertDesk } from "./alerts.ts";
import { claudeReader } from "./claude.ts";

export async function openDashboard(vault: Vault, keys: Keys, env: Env, alerts: AlertDesk, dist?: string): Promise<Server> {
  const contract = allowanceOf(env), password = need(env, "SCRIP_PASSWORD");
  const claude = env("SCRIP_CLAUDE"), model = env("SCRIP_CLAUDE_MODEL");
  if (claude && claude !== "on") throw new Error("SCRIP_CLAUDE can only be \"on\"; leave it out to keep Claude off");
  const { payAddress } = await Wallet.open(keys.keyring());
  return createApp({
    vault, password, alerts, ...(dist ? { dist } : {}),
    addresses: { pay: payAddress, wallet: keys.account.address, ...(contract ? { contract } : {}) },
    ...(claude ? { reader: claudeReader(model ? { model } : {}) } : {}),
  });
}
