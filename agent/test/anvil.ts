// A local copy of BNB mainnet with Scrip's real contract on it, for the tests that need one.
// Nothing reaches the network: every transaction stays in this copy.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { BNB } from "@scrip/anoma/bnb";
import { createTestClient, encodeAbiParameters, http, parseAbiParameters, publicActions, walletActions, type Address, type Hex } from "viem";
import { bsc } from "viem/chains";

export const $ = (n: number) => BigInt(n) * 10n ** 18n;
/** Owns the contract in the copy. Nobody has its key; the copy lets it act without one. */
export const OWNER: Address = "0x1111111111111111111111111111111111111111";

/** Starts the copy with an allowance contract that holds 500 USDC and lets `agent` take 200 a day. */
export async function startCopy(agent: Address, port: number, actors: Address[] = []) {
  const url = `http://127.0.0.1:${port}`;
  const node = createTestClient({ mode: "anvil", chain: bsc, transport: http(url), pollingInterval: 100 }).extend(publicActions).extend(walletActions);
  const arch = process.arch === "x64" ? "amd64" : process.arch;
  const program = createRequire(import.meta.url).resolve(`@foundry-rs/anvil-${process.platform}-${arch}/bin/${process.platform === "win32" ? "anvil.exe" : "anvil"}`);
  const anvil = spawn(program, ["--fork-url", process.env["BSC_RPC_URL"] ?? "https://bsc-rpc.publicnode.com", "--port", String(port), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 120 && !(await node.getBlockNumber().catch(() => 0n)); i++) await sleep(250);
  for (const address of [OWNER, ...actors]) {
    await node.impersonateAccount({ address });
    await node.setBalance({ address, value: $(1) });
  }
  await node.setBalance({ address: agent, value: 10n ** 16n });
  const mined = async (hash: Hex) => {
    const r = await node.waitForTransactionReceipt({ hash });
    assert.equal(r.status, "success");
    return r;
  };
  const { abi, bytecode } = JSON.parse(readFileSync(join(import.meta.dirname, "../../contracts/out/Allowance.sol/Allowance.json"), "utf8"));
  const deploy = (bytecode.object + encodeAbiParameters(parseAbiParameters("address, address"), [OWNER, agent]).slice(2)) as Hex;
  const allowance = (await mined(await node.sendTransaction({ account: OWNER, data: deploy, to: null }))).contractAddress!;
  await node.request({ method: "anvil_dealERC20" as any, params: [allowance, BNB.tokens.USDC, `0x${$(500).toString(16)}`] as any });
  const asOwner = async (functionName: string, args: unknown[]) => mined(await node.writeContract({ account: OWNER, address: allowance, abi, functionName, args }));
  await asOwner("setLimit", [BNB.tokens.USDC, $(200), 86_400, 0]);
  return { url, node, allowance, mined, asOwner, stop: () => anvil.kill() };
}
