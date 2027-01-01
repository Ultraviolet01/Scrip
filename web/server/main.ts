// Starts the dashboard. `npm run web` builds the pages and runs this.

import { join } from "node:path";
import { startSdk, Wallet } from "@scrip/anoma";
import { deriveKeys, Vault } from "@scrip/agent";
import { isAddress } from "viem";
import { createApp } from "./app.ts";
import { claudeReader } from "./claude.ts";

const env = (name: string) => process.env[name] || undefined;
const need = (name: string): string => {
  const value = env(name);
  if (value) return value;
  throw new Error(`set ${name} first`);
};

try {
  const keys = deriveKeys(need("SCRIP_SECRET"));
  const contract = env("SCRIP_ALLOWANCE");
  if (contract && !isAddress(contract)) throw new Error("SCRIP_ALLOWANCE is not an address");
  const password = need("SCRIP_PASSWORD");
  await startSdk();
  const { payAddress } = await Wallet.open(keys.keyring());
  const vault = new Vault(env("SCRIP_DB") ?? "scrip.db", keys.state);
  vault.load(); // a wrong secret should stop us here, not on the first visit
  const claude = env("SCRIP_CLAUDE"), model = env("SCRIP_CLAUDE_MODEL");
  if (claude && claude !== "on") throw new Error("SCRIP_CLAUDE can only be \"on\"; leave it out to keep Claude off");
  const app = createApp({
    vault, password, dist: join(import.meta.dirname, "../dist"),
    addresses: { pay: payAddress, wallet: keys.account.address, ...(contract ? { contract } : {}) },
    ...(claude ? { reader: claudeReader(model ? { model } : {}) } : {}),
  });
  // Only this computer can reach it, unless HOST says otherwise.
  const host = env("HOST") ?? "127.0.0.1", port = Number(env("PORT") ?? 4700);
  app.listen(port, host, () => console.log(`Scrip's dashboard: http://${host}:${port}/app`));
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      app.close(() => vault.close());
      app.closeAllConnections();
    });
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
