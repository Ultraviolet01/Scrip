// The agent's public side on a local copy of BNB mainnet, with the real USDC, Permit2 and
// AnomaPay addresses. Sends nothing to the network: npm run test:fork -w agent

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { BNB, buildDeposit, startSdk } from "@scrip/anoma";
import { encodeAbiParameters, keccak256, parseAbi, parseAbiParameters, stringToBytes, type Address } from "viem";
import { BnbTreasury, deriveKeys } from "../src/index.ts";
import { $, OWNER, startCopy } from "./anvil.ts";

const keys = deriveKeys(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"));
const agent = keys.account.address;
let copy: Awaited<ReturnType<typeof startCopy>>, treasury: BnbTreasury;

before(async () => {
  copy = await startCopy(agent, 8600 + (process.pid % 300), [BNB.forwarder]);
  treasury = new BnbTreasury(copy.url, keys.account, copy.allowance);
  await startSdk();
});
after(() => copy?.stop());

test("draws from the real contract up to the limit, and deposits through the real Permit2", async () => {
  const { node, mined } = copy;
  assert.deepEqual(await treasury.rules(), { owner: OWNER, agent, locked: false, limits: { USDC: { cap: $(200), window: 86_400, until: 0 }, USDT: { cap: 0n, window: 0, until: 0 } } });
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
  const { asOwner } = copy;
  await asOwner("setPaused", [true]);
  assert.equal(await treasury.available("USDC"), 0n);
  await assert.rejects(treasury.draw("USDC", $(1)), /IsPaused/);
  await asOwner("setPaused", [false]);
  assert.equal(await treasury.available("USDC"), $(50));
  await asOwner("setAgent", ["0x2222222222222222222222222222222222222222"]);
  assert.equal(await treasury.available("USDC"), 0n);
  await assert.rejects(treasury.draw("USDC", $(1)), /NotAgent/);
});
