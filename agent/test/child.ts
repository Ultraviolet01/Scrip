// The agent as a process of its own, for kill.test.ts to kill. Everything it asks goes through one address.

import { Backend, Indexer, Wallet, type Chain } from "@scrip/anoma";
import { Agent, deriveKeys, type Treasury } from "../src/index.ts";
import { openFile } from "../src/file.ts";
import { fromJson, toJson } from "../src/records.ts";

const [url, path, secret, start, rounds] = process.argv.slice(2) as [string, string, string, string, string];
const keys = deriveKeys(secret);
const clock = { now: Number(start) };

/** An object that really lives in the test: each call travels there and back. */
function far<T extends object>(name: string): T {
  const call = (method: string) => async (...args: unknown[]) => {
    const response = await fetch(`${url}/rpc/${name}/${method}`, { method: "POST", body: toJson({ now: clock.now, args }) });
    const answer = fromJson(await response.text());
    if ("error" in answer) throw new Error(answer.error);
    return answer.result;
  };
  return new Proxy({}, { get: (_, method) => call(String(method)) }) as T;
}

const vault = openFile(path, keys.state);
vault.becomeRunner();
const agent = new Agent({
  vault, wallet: await Wallet.open(keys.keyring()), backend: new Backend({ url }), indexer: new Indexer({ url }), chain: far<Chain>("chain"), treasury: far<Treasury>("treasury"),
  account: keys.account, timingKey: keys.timing, now: () => clock.now,
});
for (let i = 0; i < Number(rounds); i++, clock.now += 10 * 60_000) await agent.round({ live: true });
vault.close();
