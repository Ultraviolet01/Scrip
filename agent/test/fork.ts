// The agent's public side on a local copy of BNB mainnet, with the real USDC, Permit2 and
// AnomaPay addresses. Sends nothing to the network: npm run test:fork -w agent

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BNB, buildDeposit, startSdk } from "@scrip/anoma";
import { createTestClient, encodeAbiParameters, http, keccak256, parseAbi, parseAbiParameters, publicActions, stringToBytes, walletActions, type Address, type Hex } from "viem";
import { bsc } from "viem/chains";
import { BnbTreasury, deriveKeys } from "../src/index.ts";

const PORT = 8600 + (process.pid % 300), URL = `http://127.0.0.1:${PORT}`;
const $ = (n: number) => BigInt(n) * 10n ** 18n;
const owner: Address = "0x1111111111111111111111111111111111111111";
const keys = deriveKeys(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"));
const agent = keys.account.address;
const node = createTestClient({ mode: "anvil", chain: bsc, transport: http(URL) }).extend(publicActions).extend(walletActions);
const abi = parseAbi(["function setLimit(address,uint192,uint32,uint32)", "function setPaused(bool)", "function setAgent(address)"]);
let anvil: ChildProcess, allowance: Address, treasury: BnbTreasury;

const mined = async (hash: Hex) => {
  const r = await node.waitForTransactionReceipt({ hash });
  assert.equal(r.status, "success");
  return r;
};
const asOwner = async (functionName: any, args: any) => mined(await node.writeContract({ account: owner, address: allowance, abi, functionName, args }));

before(async () => {
  const arch = process.arch === "x64" ? "amd64" : process.arch;
  const bin = createRequire(import.meta.url).resolve(`@foundry-rs/anvil-${process.platform}-${arch}/bin/${process.platform === "win32" ? "anvil.exe" : "anvil"}`);
  anvil = spawn(bin, ["--fork-url", process.env["BSC_RPC_URL"] ?? "https://bsc-rpc.publicnode.com", "--port", String(PORT), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 60 && !(await node.getBlockNumber().catch(() => 0n)); i++) await sleep(500);
  for (const address of [owner, BNB.forwarder] as Address[]) {
    await node.impersonateAccount({ address });
    await node.setBalance({ address, value: $(1) });
  }
  await node.setBalance({ address: agent, value: 10n ** 16n });
  const { bytecode } = JSON.parse(readFileSync(join(import.meta.dirname, "../../contracts/out/Allowance.sol/Allowance.json"), "utf8"));
  const deploy = (bytecode.object + encodeAbiParameters(parseAbiParameters("address, address"), [owner, agent]).slice(2)) as Hex;
  allowance = (await mined(await node.sendTransaction({ account: owner, data: deploy, to: null }))).contractAddress!;
  await node.request({ method: "anvil_dealERC20" as any, params: [allowance, BNB.tokens.USDC, `0x${$(500).toString(16)}`] as any });
  await asOwner("setLimit", [BNB.tokens.USDC, $(200), 86_400, 0]);
  treasury = new BnbTreasury(URL, keys.account, allowance);
  await startSdk();
});
after(() => anvil?.kill());

test("draws from the real contract up to the limit, and deposits through the real Permit2", async () => {
  assert.deepEqual([await treasury.available("USDC"), await treasury.held("USDC"), await treasury.wallet("USDC"), await treasury.busy()], [$(200), $(500), 0n, false]);
  await treasury.draw("USDC", $(150));
  assert.deepEqual([await treasury.available("USDC"), await treasury.held("USDC"), await treasury.wallet("USDC")], [$(50), $(350), $(150)]);
  await assert.rejects(treasury.draw("USDC", $(51)), /OverLimit/);

  await treasury.allowPermit2("USDC", $(150));
  const count = await node.getTransactionCount({ address: agent });
  await treasury.allowPermit2("USDC", $(150));
  assert.equal(await node.getTransactionCount({ address: agent }), count, "approved once");

  const now = Number((await node.getBlock()).timestamp);
  const { permit } = await buildDeposit({ id: "fork", token: "USDC", amount: $(150), account: keys.account, keyring: keys.keyring(), deadline: now + 1800 });
  assert.equal((await treasury.permit(permit.nonce)).used, false);
  // What AnomaPay's forwarder does when the deposit lands.
  await mined(await node.writeContract({
    account: BNB.forwarder as Address,
    address: BNB.permit2,
    abi: parseAbi([
      "struct TokenPermissions { address token; uint256 amount; }",
      "struct PermitTransferFrom { TokenPermissions permitted; uint256 nonce; uint256 deadline; }",
      "struct SignatureTransferDetails { address to; uint256 requestedAmount; }",
      "function permitWitnessTransferFrom(PermitTransferFrom permit, SignatureTransferDetails transferDetails, address owner, bytes32 witness, string witnessTypeString, bytes signature)",
    ]),
    functionName: "permitWitnessTransferFrom",
    args: [
      { permitted: { token: permit.token, amount: permit.amount }, nonce: permit.nonce, deadline: permit.deadline },
      { to: BNB.forwarder, requestedAmount: permit.amount },
      agent,
      keccak256(encodeAbiParameters(parseAbiParameters("bytes32, bytes32"), [keccak256(stringToBytes("Witness(bytes32 actionTreeRoot)")), permit.root])),
      "Witness witness)TokenPermissions(address token,uint256 amount)Witness(bytes32 actionTreeRoot)",
      permit.signature,
    ],
  }));
  assert.equal(await treasury.wallet("USDC"), 0n);
  await node.mine({ blocks: 130 }); // so the block with the deposit is final
  const after = await treasury.permit(permit.nonce);
  assert.equal(after.used, true);
  assert.ok(after.asOf >= now);
  assert.equal((await treasury.permit(permit.nonce + 1n)).used, false);
});

test("a paused or replaced agent can draw nothing", async () => {
  await asOwner("setPaused", [true]);
  assert.equal(await treasury.available("USDC"), 0n);
  await assert.rejects(treasury.draw("USDC", $(1)), /IsPaused/);
  await asOwner("setPaused", [false]);
  assert.equal(await treasury.available("USDC"), $(50));
  await asOwner("setAgent", ["0x2222222222222222222222222222222222222222"]);
  assert.equal(await treasury.available("USDC"), 0n);
  await assert.rejects(treasury.draw("USDC", $(1)), /NotAgent/);
});
