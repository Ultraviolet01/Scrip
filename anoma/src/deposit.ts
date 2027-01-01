// Moves public USDC or USDT from the agent's BNB wallet into its private balance.

import { NullifierKey, TransferBuilder, type Parameters, type UserKeyring } from "@anomaorg/anoma-app-sdk";
import type { Token } from "@scrip/core";
import { hexToBytes, keccak256, pad, stringToBytes, toBytes, type Hex, type LocalAccount } from "viem";
import { BNB } from "./bnb.ts";
import { startSdk } from "./sdk.ts";

const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

const types = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "Witness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Witness: [{ name: "actionTreeRoot", type: "bytes32" }],
} as const;

export interface Deposit {
  parameters: Parameters;
  /** Nullifier of the private note it creates, to recognise the money when it arrives. */
  note: Hex;
  permit: { token: Hex; amount: bigint; nonce: bigint; deadline: bigint; root: Hex; signature: Hex };
}

/**
 * Builds a signed deposit. The permit's nonce comes from `id`, and Permit2 takes
 * each nonce once, so retrying under the same id can never deposit twice.
 * The wallet must have approved Permit2 for the token.
 */
export async function buildDeposit(x: { id: string; token: Token; amount: bigint; account: LocalAccount; keyring: UserKeyring; deadline: number }): Promise<Deposit> {
  if (x.amount <= 0n) throw new Error("the amount must be above zero");
  await startSdk();
  const builder = await TransferBuilder.init(BNB.transferLogic.slice(2));
  const token = BNB.tokens[x.token];
  const mint = builder.client.createMintResources({ userAddress: x.account.address, forwarderAddress: BNB.forwarder, token, quantity: x.amount, keyring: x.keyring });
  const root: Hex = `0x${mint.actionTree.root().toHex().replace(/^0x/, "")}`;
  const nonce = BigInt(keccak256(stringToBytes(`scrip deposit ${x.id}`)));
  const deadline = BigInt(x.deadline);
  const signature = await x.account.signTypedData({
    domain: { name: "Permit2", chainId: BNB.chainId, verifyingContract: BNB.permit2 },
    types,
    primaryType: "PermitWitnessTransferFrom",
    message: { permitted: { token, amount: x.amount }, spender: BNB.forwarder, nonce, deadline, witness: { actionTreeRoot: root } },
  });
  const parameters = builder.buildMintParameters(
    mint,
    { deadline: x.deadline, nonce: base64(pad(toBytes(nonce), { size: 32 })), signature: base64(hexToBytes(signature)) },
    x.account.address,
    token,
    x.keyring,
  );
  const note: Hex = `0x${mint.createdResource.nullifier(new NullifierKey(x.keyring.nullifierKeyPair.nk)).toHex().replace(/^0x/, "").toLowerCase()}`;
  return { parameters, note, permit: { token, amount: x.amount, nonce, deadline, root, signature } };
}
