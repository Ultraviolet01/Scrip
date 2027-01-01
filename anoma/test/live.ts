// Read-only checks against the real contracts on BNB mainnet: npm run test:live -w anoma
import assert from "node:assert/strict";
import { test } from "node:test";
import { createUserKeyring } from "@anomaorg/anoma-app-sdk";
import { encodeAbiParameters, erc20Abi, keccak256, parseAbi, parseAbiItem, parseAbiParameters, stringToBytes } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { BNB } from "../src/bnb.ts";
import { BnbChain } from "../src/chain.ts";
import { buildDeposit } from "../src/deposit.ts";
import { startSdk } from "../src/sdk.ts";

const chain = new BnbChain(process.env["BSC_RPC_URL"] ?? "https://bsc-rpc.publicnode.com");
const { client } = chain;

test("the fixed addresses are AnomaPay's live contracts", async () => {
  const abi = parseAbi(["function getProtocolAdapter() view returns (address)", "function getLogicRef() view returns (bytes32)"]);
  assert.equal(await client.getChainId(), BNB.chainId);
  assert.equal(await client.readContract({ address: BNB.forwarder, abi, functionName: "getProtocolAdapter" }), BNB.adapter);
  assert.equal(await client.readContract({ address: BNB.forwarder, abi, functionName: "getLogicRef" }), BNB.transferLogic);
  assert.ok(await client.getCode({ address: BNB.permit2 }));
  for (const [symbol, address] of Object.entries(BNB.tokens)) {
    assert.equal(await client.readContract({ address, abi: erc20Abi, functionName: "symbol" }), symbol);
    assert.equal(await client.readContract({ address, abi: erc20Abi, functionName: "decimals" }), 18);
  }
});

test("outcomes are read correctly from a real AnomaPay transfer", async (t) => {
  const head = await client.getBlockNumber();
  const event = parseAbiItem("event ActionExecuted(bytes32 actionTreeRoot, bytes32[] nullifiers, bytes32[] consumedLogicRefs, bytes32[] commitments, bytes32[] createdLogicRefs)");
  const [real] = await client.getLogs({ address: BNB.adapter, event, strict: true, fromBlock: head - 4_900n, toBlock: head - 20n });
  if (!real) return t.skip("nobody used AnomaPay in the last half hour");
  const notes = [...real.args.nullifiers], outputs = [...real.args.commitments], since = Date.now() - 40 * 60_000;
  const nobody = `0x${"11".repeat(32)}` as const;
  assert.deepEqual(await chain.outcome({ notes, outputs, since }), { state: "landed", txHash: real.transactionHash });
  assert.deepEqual(await chain.outcome({ notes, outputs, since: Date.now(), txHash: real.transactionHash }), { state: "landed", txHash: real.transactionHash });
  assert.deepEqual(await chain.outcome({ notes, outputs: [nobody], since }), { state: "dead" });
  assert.deepEqual(await chain.outcome({ notes: [...notes, nobody], outputs, since }), { state: "not-landed" });
});

test("the real Permit2 accepts our deposit signature", async () => {
  await startSdk();
  const account = privateKeyToAccount(generatePrivateKey());
  const keyring = createUserKeyring(crypto.getRandomValues(new Uint8Array(32)));
  const { permit } = await buildDeposit({ id: "live", token: "USDC", amount: 10n ** 18n, account, keyring, deadline: Math.floor(Date.now() / 1000) + 600 });
  // Called as the forwarder would, without sending anything. The throwaway wallet has
  // no money, so a good signature gets as far as the token transfer and stops there.
  const call = (amount: bigint) =>
    client.simulateContract({
      account: BNB.forwarder,
      address: BNB.permit2,
      abi: parseAbi([
        "struct TokenPermissions { address token; uint256 amount; }",
        "struct PermitTransferFrom { TokenPermissions permitted; uint256 nonce; uint256 deadline; }",
        "struct SignatureTransferDetails { address to; uint256 requestedAmount; }",
        "function permitWitnessTransferFrom(PermitTransferFrom permit, SignatureTransferDetails transferDetails, address owner, bytes32 witness, string witnessTypeString, bytes signature)",
        "error InvalidSigner()",
      ]),
      functionName: "permitWitnessTransferFrom",
      args: [
        { permitted: { token: permit.token, amount }, nonce: permit.nonce, deadline: permit.deadline },
        { to: BNB.forwarder, requestedAmount: amount },
        account.address,
        keccak256(encodeAbiParameters(parseAbiParameters("bytes32, bytes32"), [keccak256(stringToBytes("Witness(bytes32 actionTreeRoot)")), permit.root])),
        "Witness witness)TokenPermissions(address token,uint256 amount)Witness(bytes32 actionTreeRoot)",
        permit.signature,
      ],
    });
  await assert.rejects(call(permit.amount), /TRANSFER_FROM_FAILED/);
  await assert.rejects(call(permit.amount + 1n), /InvalidSigner/);
});
