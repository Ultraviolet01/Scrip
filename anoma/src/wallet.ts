// The agent's private balance: its notes, and building transfers out of them.

import {
  AuthorityVerifyingKey, calculateLabelRef, calculateValueRefFromAuth, decodePayAddress, deserializeResourcesPayload, extractUserPublicKeys, getPayAddressFromKeyring, isValidPayAddress, NullifierKey,
  PayloadBuilder, Resource, selectUTXOs, TransferBuilder, type CreateIntent, type EncodedResource, type Parameters, type ResolvedIntent, type TokenRegistry, type UserKeyring, type UserPublicKeys,
} from "@anomaorg/anoma-app-sdk";
import type { Item, Token } from "@scrip/core";
import { bytesToHex, isAddressEqual, type Hex } from "viem";
import { BNB } from "./bnb.ts";
import { startSdk } from "./sdk.ts";
import type { Indexer, Network } from "./services.ts";

export interface Note {
  nullifier: Hex;
  token: Token;
  quantity: bigint;
  resource: EncodedResource;
}

export interface BuiltTransfer {
  parameters: Parameters;
  /** Nullifiers of the notes it spends. */
  notes: Hex[];
  /** Tags of the notes it creates. */
  outputs: Hex[];
}

export class NotEnough extends Error {
  readonly missing: bigint;
  constructor(token: Token, missing: bigint) {
    super(`not enough private ${token}`);
    this.name = "NotEnough";
    this.missing = missing;
  }
}

export const isPayAddress = isValidPayAddress;

const tag = (d: { toHex(): string }): Hex => `0x${d.toHex().replace(/^0x/, "").toLowerCase()}`;
const sum = (notes: readonly { quantity: bigint }[]) => notes.reduce((s, n) => s + n.quantity, 0n);

export class Wallet {
  readonly keyring: UserKeyring;
  readonly #builder: TransferBuilder;
  readonly #keys: UserPublicKeys;

  private constructor(keyring: UserKeyring, builder: TransferBuilder) {
    this.keyring = keyring;
    this.#builder = builder;
    this.#keys = extractUserPublicKeys(keyring);
  }

  static async open(keyring: UserKeyring): Promise<Wallet> {
    await startSdk();
    return new Wallet(keyring, await TransferBuilder.init(BNB.transferLogic.slice(2)));
  }

  get payAddress(): string {
    return getPayAddressFromKeyring(this.keyring);
  }

  /** Unspent notes this keyring owns and can spend. */
  async notes(indexer: Indexer): Promise<Note[]> {
    const mine = await this.#received(indexer);
    const spent = await indexer.spent(mine.map((n) => n.nullifier));
    return mine.filter((n) => !spent.has(n.nullifier));
  }

  /** Nullifiers of the notes this keyring had and has spent. */
  async spent(indexer: Indexer): Promise<Set<Hex>> {
    return indexer.spent((await this.#received(indexer)).map((n) => n.nullifier));
  }

  /** The transaction that gave this keyring one of these notes, by their tags. A transfer's own change proves that it landed. */
  async arrival(outputs: Hex[], indexer: Indexer): Promise<Hex | undefined> {
    return (await this.#received(indexer)).find((n) => outputs.includes(n.tag))?.txHash;
  }

  /** Every note this keyring was ever sent, spent or not. */
  async #received(indexer: Indexer): Promise<(Note & { tag: Hex; txHash: Hex })[]> {
    const encrypted = await indexer.notes(this.keyring);
    const opened = await deserializeResourcesPayload(
      this.keyring.encryptionKeyPair.privateKey,
      encrypted.map((n) => ({ payload: n.payload, transactionHash: n.txHash, transactionTimestamp: 0, chainId: BNB.chainId })),
    );
    const key = new NullifierKey(this.keyring.nullifierKeyPair.nk);
    const mine = new Map<Hex, Note & { tag: Hex; txHash: Hex }>();
    for (const { encoded, resource, forwarder, erc20TokenAddress, transactionHash } of opened) {
      const token = (Object.keys(BNB.tokens) as Token[]).find((t) => isAddressEqual(BNB.tokens[t], erc20TokenAddress));
      if (!token || !isAddressEqual(forwarder, BNB.forwarder) || !this.#owns(encoded, token)) continue;
      const nullifier = tag(resource.nullifier(key));
      mine.set(nullifier, { nullifier, token, quantity: encoded.quantity, resource: encoded, tag: tag(resource.commitment()), txHash: transactionHash as Hex });
    }
    return [...mine.values()];
  }

  /** Anyone can send any bytes here, so a note counts only if its contents match our keys and the token it claims. */
  #owns(r: EncodedResource, token: Token): boolean {
    const same = (encoded: string, expected: Uint8Array) => bytesToHex(Buffer.from(encoded, "base64")) === bytesToHex(expected);
    return (
      !r.isEphemeral &&
      r.quantity > 0n &&
      same(r.logicRef, Buffer.from(BNB.transferLogic.slice(2), "hex")) &&
      same(r.labelRef, calculateLabelRef(BNB.forwarder, BNB.tokens[token]).toBytes()) &&
      same(r.nkCommitment, this.#keys.nullifierKeyCommitment) &&
      same(r.valueRef, calculateValueRefFromAuth(new AuthorityVerifyingKey(this.#keys.authorityPublicKey), bytesToHex(this.#keys.encryptionPublicKey)).toBytes())
    );
  }

  /**
   * One transfer that pays every item, pays the fee and returns the change, all
   * or nothing. `mustSpend` lists groups of notes: it spends at least one of each.
   * Unsigned transfers are only good for asking the fee.
   */
  build(x: { items: Item[]; notes: Note[]; mustSpend: string[][]; fee: bigint; network: Network; sign: boolean }): BuiltTransfer {
    const token = x.items[0]?.token;
    if (!token || x.items.some((i) => i.token !== token)) throw new Error("a transfer pays in exactly one token");
    const registry: TokenRegistry = { address: BNB.tokens[token], symbol: token, name: token, decimals: 18, network: x.network.name, feeEnabled: true };

    const out: [UserPublicKeys, bigint][] = x.items.map((i) => {
      if (i.amount <= 0n) throw new Error("the amount must be above zero");
      return [decodePayAddress(i.address), i.amount];
    });
    if (x.fee > 0n) out.push([x.network.feeKeys, x.fee]);
    const total = out.reduce((s, [, q]) => s + q, 0n);
    const inputs = pickNotes(x.notes.filter((n) => n.token === token), total, x.mustSpend);
    if (!inputs) throw new NotEnough(token, total - sum(x.notes.filter((n) => n.token === token)));
    const change = sum(inputs) - total;
    if (change > 0n) out.push([this.#keys, change]);

    const intents: ResolvedIntent[] = [
      ...inputs.map((n) => ({
        consume: { type: "AnomaAddress" as const, userPublicKeys: this.#keys, resource: Resource.decode(n.resource), nullifierKey: new NullifierKey(this.keyring.nullifierKeyPair.nk), token: registry },
      })),
      ...out.map(([userPublicKeys, quantity]): { create: CreateIntent } => ({
        create: {
          resource: this.#builder.client.createTransferResource({ forwarderAddress: BNB.forwarder, token: BNB.tokens[token], quantity, receiverPublicKeys: userPublicKeys }),
          receiver: { type: "AnomaAddress", userPublicKeys, quantity, token: registry },
        },
      })),
    ];
    const payload = new PayloadBuilder({ intents });
    if (x.sign) payload.withAuthorization(this.keyring.authorityKeyPair.privateKey);
    return {
      parameters: payload.build(),
      notes: payload.nullifiers.map(tag),
      outputs: payload.intents.flatMap((i) => ("create" in i ? [tag(i.create.resource.commitment())] : [])),
    };
  }
}

/** Notes worth at least `total`, with at least one from every group in `mustSpend`. Undefined if that is impossible. */
export function pickNotes(notes: Note[], total: bigint, mustSpend: string[][]): Note[] | undefined {
  const picked: Note[] = [];
  for (const group of mustSpend) {
    if (picked.some((n) => group.includes(n.nullifier))) continue;
    const options = notes.filter((n) => group.includes(n.nullifier)).sort((a, b) => (a.quantity < b.quantity ? 1 : -1));
    if (!options[0]) return undefined;
    picked.push(options[0]);
  }
  const rest = selectUTXOs(notes.filter((n) => !picked.includes(n)), total - sum(picked));
  return rest && [...picked, ...rest];
}
