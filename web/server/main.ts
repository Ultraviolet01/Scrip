// Starts the dashboard. `npm run web` builds the pages and runs this.

import { join } from "node:path";
import { startSdk } from "@scrip/anoma";
import { deriveKeys, need } from "@scrip/agent";
import { openFile } from "@scrip/agent/file";
import { alertDesk, LOOK_MS } from "./alerts.ts";
import { openDashboard } from "./open.ts";

const env = (name: string) => process.env[name] || undefined;

try {
  const keys = deriveKeys(need(env, "SCRIP_SECRET"));
  await startSdk();
  const vault = openFile(env("SCRIP_DB") ?? "scrip.db", keys.state);
  vault.load(); // a wrong secret should stop us here, not on the first visit
  const alerts = alertDesk(vault, Date.now);
  const app = await openDashboard(vault, keys, env, alerts, join(import.meta.dirname, "../dist"));
  // A failed look says so by name only: the details can hold something private.
  const looking = setInterval(() => void alerts.look().catch((e) => console.error(`could not check on the agent: ${e instanceof Error ? e.name : "unknown"}`)), LOOK_MS);
  // Only this computer can reach it, unless HOST says otherwise.
  const host = env("HOST") ?? "127.0.0.1", port = Number(env("PORT") ?? 4700);
  app.listen(port, host, () => console.log(`Scrip's dashboard: http://${host}:${port}/app`));
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      clearInterval(looking);
      app.close(() => vault.close());
      app.closeAllConnections();
    });
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
