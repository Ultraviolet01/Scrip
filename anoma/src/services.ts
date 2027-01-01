// AnomaPay's proving service and note indexer.
//
// SDK 2.0.1 ships no client for them. Paths and answers follow the client in
// SDK 0.18.1; the transaction body follows the types in 2.0.1. Neither has been
// tried against the real servers yet, so answers are checked strictly.

import { type Parameters, type UserKeyring, type UserPublicKeys } from "@anomaorg/anoma-app-sdk";
import { bytesToHex, hexToBytes, isAddressEqual, type Address, type Hex } from "viem";
import { z } from "zod";
import { BNB } from "./bnb.ts";
import { request, ServiceError, type Service } from "./http.ts";

const hex = z.string().regex(/^(0x)?([0-9a-fA-F]{2})+$/).transform((s) => `0x${s.replace(/^0x/, "").toLowerCase()}` as Hex);
const address = hex.refine((s) => s.length === 42);
const whole = z.string().regex(/^\d+$/).transform(BigInt);

const networkSchema = z.object({
  chain: z.string().min(1),
  chainId: z.number(),
  enabled: z.boolean(),
  protocolAdapterAddress: address,
  forwarderAddress: address,
  transferLogicVerifyingKey: hex,
  feeDiscoveryPk: hex,
  feeEncryptionPk: hex,
  feeAuthorityPk: hex,
  feeNullifierKeyCommitment: hex,
});

/** What the server says about BNB Chain, after checking it against the published contracts. */
export interface Network {
  name: string;
  feeKeys: UserPublicKeys;
}

export type RequestStatus = { status: "working" | "completed" | "failed"; txHash?: Hex; error?: string };

/** The SDK names note fields in camelCase; the server expects snake_case for those, and only those. */
export function toWire(parameters: Parameters) {
  const snake = (resource: object) => Object.fromEntries(Object.entries(resource).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), v]));
  return {
    resources: parameters.resources.map((r) =>
      "consumed" in r ? { consumed: { ...r.consumed, resource: snake(r.consumed.resource) } } : { created: { ...r.created, resource: snake(r.created.resource) } },
    ),
  };
}

export class Backend {
  readonly #service: Service;
  #network: Promise<Network> | undefined;

  constructor(service: Service) {
    this.#service = service;
  }

  /** Reads and checks the server's settings once. A failure is not remembered. */
  network(): Promise<Network> {
    return (this.#network ??= this.#loadNetwork().catch((e) => {
      this.#network = undefined;
      throw e;
    }));
  }

  async #loadNetwork(): Promise<Network> {
    const all = await request(this.#service, "AnomaPay settings", z.object({ configurations: z.array(z.object({ chainId: z.number() }).loose()) }), "/api/v1/configuration/all");
    const found = all.configurations.find((c) => c.chainId === BNB.chainId);
    if (!found) throw new ServiceError("AnomaPay settings: BNB Chain is not offered");
    const parsed = networkSchema.safeParse(found);
    if (!parsed.success) throw new ServiceError(`AnomaPay settings: unexpected answer for BNB Chain (${parsed.error.issues.map((i) => i.path.join(".")).join(", ")})`);
    const n = parsed.data;
    if (!n.enabled) throw new ServiceError("AnomaPay settings: BNB Chain is switched off");
    if (!isAddressEqual(n.protocolAdapterAddress, BNB.adapter) || !isAddressEqual(n.forwarderAddress, BNB.forwarder) || n.transferLogicVerifyingKey !== BNB.transferLogic) {
      throw new ServiceError("AnomaPay settings: the contracts differ from the published ones, so nothing is sent");
    }
    return {
      name: n.chain,
      feeKeys: {
        authorityPublicKey: Uint8Array.from(hexToBytes(n.feeAuthorityPk)),
        discoveryPublicKey: Uint8Array.from(hexToBytes(n.feeDiscoveryPk)),
        encryptionPublicKey: Uint8Array.from(hexToBytes(n.feeEncryptionPk)),
        nullifierKeyCommitment: Uint8Array.from(hexToBytes(n.feeNullifierKeyCommitment)),
      },
    };
  }

  /** The fee for a transaction, in the token's smallest unit. */
  async fee(token: string, parameters: Parameters): Promise<bigint> {
    const { name } = await this.network();
    const f = await request(this.#service, "AnomaPay fee", z.object({ baseFee: whole, percentageFee: whole }), `/api/v1/transactions/${encodeURIComponent(name)}/estimate-fee`, { feeToken: token, transaction: toWire(parameters) });
    return f.baseFee + f.percentageFee;
  }

  /** Hands over a signed transaction. Returns the id to ask about it with. */
  async submit(parameters: Parameters): Promise<string> {
    const { name } = await this.network();
    return (await request(this.#service, "AnomaPay submit", z.object({ requestId: z.uuid() }), `/api/v1/transactions/${encodeURIComponent(name)}`, toWire(parameters))).requestId;
  }

  async status(requestId: string): Promise<RequestStatus> {
    const r = await request(
      this.#service,
      "AnomaPay status",
      z.object({
        status: z.enum(["pending", "validating", "proofGeneration", "broadcast", "completed", "failed"]),
        transactionHash: hex.nullish(),
        error: z.string().nullish(),
      }),
      `/api/v1/transactions/${encodeURIComponent(requestId)}`,
    );
    const status = r.status === "completed" || r.status === "failed" ? r.status : "working";
    return { status, ...(r.transactionHash ? { txHash: r.transactionHash } : {}), ...(r.error ? { error: r.error } : {}) };
  }
}

export interface EncryptedNote {
  payload: Hex;
  txHash: Hex;
}

export class Indexer {
  readonly #service: Service;
  constructor(service: Service) {
    this.#service = service;
  }

  /** Encrypted notes sent to this keyring on BNB Chain. Registers its discovery key the first time. */
  async notes(keyring: UserKeyring): Promise<EncryptedNote[]> {
    const key = bytesToHex(keyring.discoveryKeyPair.privateKey);
    try {
      return await this.#list(key);
    } catch (e) {
      if (!(e instanceof ServiceError) || e.status !== 404) throw e;
      await request(this.#service, "AnomaPay indexer registration", z.unknown(), "/add_key", { public_key: bytesToHex(keyring.discoveryKeyPair.publicKey), secret_key: key });
      return this.#list(key);
    }
  }

  async #list(key: Hex): Promise<EncryptedNote[]> {
    const note = z.object({ resource_payload: z.object({ blob: hex }), transaction_hash: hex });
    const r = await request(this.#service, "AnomaPay indexer", z.object({ resources: z.array(z.object({ chain: z.number(), contract: address, resources: z.array(note) })) }), `/tags/${key}`);
    return r.resources
      .filter((c) => c.chain === BNB.chainId && isAddressEqual(c.contract as Address, BNB.adapter))
      .flatMap((c) => c.resources.map((n) => ({ payload: n.resource_payload.blob, txHash: n.transaction_hash })));
  }

  /** Which of these nullifiers are already used. */
  async spent(nullifiers: Hex[]): Promise<Set<Hex>> {
    if (!nullifiers.length) return new Set();
    const r = await request(this.#service, "AnomaPay indexer", z.array(z.object({ chain_id: z.number(), nullifiers: z.array(z.object({ tag: hex })) })), "/nullifying-transactions", { nullifiers: nullifiers.map((n) => n.slice(2)) });
    return new Set(r.filter((c) => c.chain_id === BNB.chainId).flatMap((c) => c.nullifiers.map((n) => n.tag)));
  }
}
