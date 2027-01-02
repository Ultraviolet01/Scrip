// The agent as a process of its own, for kill.test.ts to kill. Everything it asks goes through one address.

import { Backend, Indexer, Wallet, type Chain } from "@scrip/anoma";
import { Agent, deriveKeys, type Treasury } from "../src/index.ts";
import { openFile } from "../src/file.ts";

const [url, path, secret, start, rounds] = process.argv.slice(2) as [string, string, string, string, string];
const keys = deriveKeys(secret);
const clock = { now: Number(start) };

/** Calls a method of an object that lives in the test. */
const remote = <T extends object>(name: string) =>
  new Proxy({} as T, {
    get: (_, method) => async (...args: unknown[]) => {
      const r = await fetch(`${url}/rpc/${name}/${String(method)}`, { method: "POST", body: JSON.stringify({ now: clock.now, args }, (_, v) => (typeof v === "bigint" ? `${v}n` : v)) });
      const { error, result } = JSON.parse(await r.text(), (_, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
      if (error) throw new Error(error);
      return result;
    },
  });

const vault = openFile(path, keys.state);
vault.becomeRunner();
const agent = new Agent({
  vault, wallet: await Wallet.open(keys.keyring()), backend: new Backend({ url }), indexer: new Indexer({ url }), chain: remote<Chain>("chain"), treasury: remote<Treasury>("treasury"),
  account: keys.account, timingKey: keys.timing, now: () => clock.now,
});
for (let i = 0; i < Number(rounds); i++, clock.now += 10 * 60_000) await agent.round({ live: true });
vault.close();
