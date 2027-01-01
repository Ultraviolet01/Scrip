// A local stand-in for AnomaPay's two services and the chain behind them.
// It does the real cryptography: it checks signatures, sums and double spends,
// and encrypts each new note to its owner. It proves nothing in zero knowledge,
// and its message format is our reading of the SDK, not the live server's.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ActionTree, AuthoritySignature, AuthorityVerifyingKey, calculateLabelRef, Ciphertext, createUserKeyring, Digest, extractUserPublicKeys, NullifierKey, PublicKey, Resource, SecretKey,
  TransferBuilder, type EncodedResource, type UserKeyring, type UserPublicKeys,
} from "@anomaorg/anoma-app-sdk";
import type { Journal, Token } from "@scrip/core";
import { bytesToHex, concatBytes, hexToBytes, numberToBytes, type Hex } from "viem";
import { Backend, BNB, Indexer, Payer, startSdk, Wallet, type Chain, type PayerOptions, type Store } from "../src/index.ts";

const b64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));
/** The SDK writes public keys as uncompressed points; everything else uses 33 bytes. */
const key33 = (s: string) => PublicKey.fromBase64(s).toBytes();
const tag = (d: { toHex(): string }): Hex => `0x${d.toHex().replace(/^0x/, "").toLowerCase()}`;
const le = (n: bigint | number, size: number) => numberToBytes(n, { size }).reverse();

/** The note's published byte layout: bincode of ResourceWithLabel in anomapay-erc20-resource. */
function noteBytes(r: EncodedResource, token: Hex, forwarder: Hex): Uint8Array {
  const bytes = (h: Hex) => concatBytes([le(20, 8), hexToBytes(h)]);
  return concatBytes([
    b64(r.logicRef), b64(r.labelRef), le(r.quantity, 16), b64(r.valueRef), Uint8Array.of(r.isEphemeral ? 1 : 0), b64(r.nonce), b64(r.nkCommitment), b64(r.randSeed), bytes(forwarder), bytes(token),
  ]);
}

export interface Permit { nonce: bigint; deadline: number; owner: Hex; token: Hex; amount: bigint }
interface Tx { hash: Hex; notes: Hex[]; outputs: Hex[]; permit?: Permit; publish: () => void }
type Mode = "ok" | "refuse" | "drop-after" | "drop-before" | "hold" | "fail";

export class Fake implements Chain {
  mode: Mode = "ok";
  fee = { base: 10n ** 16n, perNote: 10n ** 15n };
  settings: Record<string, unknown> = {};
  indexerStatus = 200;
  indexerBlind = false;
  /** How many of the newest notes the indexer does not show yet. */
  indexerLag = 0;
  submissions = 0;
  /** False: the chain still knows which notes are spent, but not by what, as free nodes do after a day or two. */
  history = true;
  /** Takes the public money of a deposit. False: the chain refuses it. */
  onDeposit: (p: Permit) => boolean = () => true;
  /** Accepted, but not yet on chain. */
  held: Tx[] = [];
  readonly landed: Tx[] = [];
  readonly fees: UserKeyring;
  url = "";
  readonly #registered = new Map<string, string>();
  readonly #notes: { discovery: string; blob: Hex; hash: Hex; contract: Hex }[] = [];
  readonly #requests = new Map<string, { status: string; transactionHash?: Hex; error?: string }>();
  #server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      try {
        const [status, json] = this.#route(req.url!, body ? JSON.parse(body) : undefined);
        if (status === 0) return void req.socket.destroy();
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      } catch (e) {
        res.writeHead(422).end(String(e));
      }
    });
  });

  private constructor(fees: UserKeyring) {
    this.fees = fees;
  }
  static async start(): Promise<Fake> {
    await startSdk();
    const fake = new Fake(createUserKeyring(crypto.getRandomValues(new Uint8Array(32))));
    await new Promise<void>((r) => fake.#server.listen(0, "127.0.0.1", r));
    fake.url = `http://127.0.0.1:${(fake.#server.address() as AddressInfo).port}`;
    return fake;
  }
  stop() {
    this.#server.closeAllConnections();
    this.#server.close();
  }

  #route(url: string, body: any): [number, unknown] {
    const keys = extractUserPublicKeys(this.fees);
    const bare = (k: Uint8Array) => bytesToHex(k).slice(2);
    if (url === "/api/v1/configuration/all") {
      const bnb = {
        chain: "bsc", chainId: 56, enabled: true, protocolAdapterAddress: BNB.adapter, forwarderAddress: BNB.forwarder, transferLogicVerifyingKey: BNB.transferLogic.slice(2),
        feeDiscoveryPk: bare(keys.discoveryPublicKey), feeEncryptionPk: bare(keys.encryptionPublicKey), feeAuthorityPk: bare(keys.authorityPublicKey), feeNullifierKeyCommitment: bare(keys.nullifierKeyCommitment), ...this.settings,
      };
      return [200, { configurations: [{ chain: "base", chainId: 8453 }, bnb] }];
    }
    if (url === "/api/v1/transactions/bsc/estimate-fee") {
      if (body.transaction.resources.some((r: any) => r.consumed?.witnessData.TokenTransferPersistent.senderAuthorizationSignature)) throw new Error("a fee question must not carry a usable signature");
      return [200, { baseFee: this.#fee(body.transaction).toString(), percentageFee: "0", token: body.feeToken }];
    }
    if (url === "/api/v1/transactions/bsc") return this.#submit(body);
    if (url.startsWith("/api/v1/transactions/")) {
      const r = this.#requests.get(url.split("/").at(-1)!);
      return r ? [200, { requestId: url.split("/").at(-1), ...r }] : [404, {}];
    }
    if (this.indexerStatus !== 200) return [this.indexerStatus, { error: `Cannot GET ${url}` }];
    if (url === "/add_key") {
      this.#registered.set(body.secret_key, body.public_key);
      return [200, {}];
    }
    if (url.startsWith("/tags/")) {
      const pk = this.#registered.get(url.slice(6));
      if (!pk) return [404, {}];
      return [200, { resources: this.#notes.slice(0, this.#notes.length - this.indexerLag).filter((n) => n.discovery === pk).map((n, i) => ({ chain: 56, contract: n.contract, resources: [{ resource_payload: { blob: n.blob, id: i }, transaction_hash: n.hash }] })) }];
    }
    if (url === "/nullifying-transactions") {
      const spent = this.indexerBlind ? [] : body.nullifiers.filter((n: string) => this.landed.some((t) => t.notes.includes(`0x${n}`)));
      return [200, [{ chain_id: 56, contract_address: BNB.adapter, nullifiers: spent.map((t: string) => ({ tag: t, timestamp: 0, transaction_hash: "0x00" })) }]];
    }
    return [404, {}];
  }

  #fee = (tx: any): bigint => this.fee.base + this.fee.perNote * BigInt(tx.resources.length);

  #submit(body: any): [number, unknown] {
    this.submissions++;
    if (this.mode === "drop-before") return [0, {}];
    if (this.mode === "refuse") return [422, { error: "fee moved" }];
    const tx = this.#check(body);
    const requestId = crypto.randomUUID();
    this.#requests.set(requestId, { status: "proofGeneration" });
    if (this.mode === "fail") this.#requests.set(requestId, { status: "failed", error: "proving failed" });
    if (this.mode === "fail" || this.mode === "hold") this.held.push(tx);
    else {
      this.land(tx);
      this.#requests.set(requestId, { status: "completed", transactionHash: tx.hash });
    }
    return this.mode === "drop-after" ? [0, {}] : [200, { requestId }];
  }

  /** Puts a transaction on chain. Like the real contract, it refuses a note that is already spent. */
  land(tx: Tx): boolean {
    if (tx.notes.some((n) => this.landed.some((t) => t.notes.includes(n)))) return false;
    if (tx.permit && !this.onDeposit(tx.permit)) return false;
    this.landed.push(tx);
    tx.publish();
    return true;
  }

  #check(body: any): Tx {
    const assert = (ok: unknown, why: string) => { if (!ok) throw new Error(why); };
    const decode = (r: any): EncodedResource => {
      assert(Object.keys(r).every((k) => !/[A-Z]/.test(k)) && typeof r.quantity === "string", "note fields are snake_case, amounts are strings");
      return { isEphemeral: r.is_ephemeral, quantity: BigInt(r.quantity), logicRef: r.logic_ref, labelRef: r.label_ref, valueRef: r.value_ref, nonce: r.nonce, randSeed: r.rand_seed, nkCommitment: r.nk_commitment };
    };
    const hash = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    const tags: Digest[] = [], notes: Hex[] = [], outputs: Hex[] = [], signatures: [string, string][] = [], publish: (() => void)[] = [];
    let sum = 0n, paidFee = 0n, permit: Permit | undefined;
    for (const { consumed, created } of body.resources) {
      const r = decode((consumed ?? created).resource), resource = Resource.decode(r);
      if (consumed) {
        const nullifier = resource.nullifier(NullifierKey.fromBase64(consumed.nullifierKey));
        tags.push(nullifier as Digest);
        notes.push(tag(nullifier));
        sum += r.quantity;
        const w = consumed.witnessData.TokenTransferPersistent;
        if (w) signatures.push([w.senderAuthorizationVerifyingKey, w.senderAuthorizationSignature]);
        else {
          const wrap = consumed.witnessData.TokenTransferEphemeralWrap;
          assert(wrap && r.isEphemeral, "unknown source");
          permit = { nonce: BigInt(bytesToHex(b64(wrap.permit2Data.nonce))), deadline: wrap.permit2Data.deadline, owner: wrap.senderWalletAddress, token: wrap.tokenContractAddress, amount: r.quantity };
        }
      } else {
        const commitment = resource.commitment();
        tags.push(commitment as Digest);
        outputs.push(tag(commitment));
        sum -= r.quantity;
        const w = created.witnessData.TokenTransferPersistent;
        assert(r.labelRef === Buffer.from(calculateLabelRef(BNB.forwarder, w.tokenContractAddress).toBytes()).toString("base64"), "label");
        const discovery = bytesToHex(key33(w.receiverDiscoveryPublicKey));
        if (discovery === bytesToHex(extractUserPublicKeys(this.fees).discoveryPublicKey)) paidFee += r.quantity;
        publish.push(() => this.addNote(r, { discovery, encryption: key33(w.receiverEncryptionPublicKey), token: w.tokenContractAddress, hash }));
      }
    }
    assert(sum === 0n, "what goes in must equal what comes out");
    const root = new ActionTree(tags).root().toBytes();
    for (const [key, signature] of signatures) new AuthorityVerifyingKey(key33(key)).verify("TokenTransferAuthorization", root, AuthoritySignature.fromBytes(b64(signature)));
    if (signatures.length) assert(paidFee >= this.#fee(body), "fee too low");
    return { hash, notes, outputs, ...(permit ? { permit } : {}), publish: () => publish.forEach((p) => p()) };
  }

  addNote(r: EncodedResource, x: { discovery: string; encryption: Uint8Array; token: Hex; hash?: Hex; forwarder?: Hex; contract?: Hex }) {
    const blob = bytesToHex(Ciphertext.encrypt(noteBytes(r, x.token, x.forwarder ?? BNB.forwarder), new PublicKey(x.encryption), SecretKey.random()).inner());
    this.#notes.push({ discovery: x.discovery, blob, hash: x.hash ?? `0x${"00".repeat(32)}`, contract: x.contract ?? BNB.adapter });
  }

  /** Gives someone private money out of nowhere. */
  async fund(to: UserPublicKeys, token: Token, quantity: bigint, change: (r: EncodedResource) => EncodedResource = (r) => r, extra: { token?: Hex; forwarder?: Hex; contract?: Hex } = {}) {
    const builder = await TransferBuilder.init(BNB.transferLogic.slice(2));
    const r = builder.client.createTransferResource({ forwarderAddress: BNB.forwarder, token: BNB.tokens[token], quantity, receiverPublicKeys: to }).withNonce(Digest.fromBytes(crypto.getRandomValues(new Uint8Array(32))));
    this.addNote(change(r.encode()), { discovery: bytesToHex(to.discoveryPublicKey), encryption: to.encryptionPublicKey, token: BNB.tokens[token], ...extra });
  }

  async outcome({ notes, outputs }: { notes: Hex[]; outputs: Hex[] }) {
    if (!notes.every((n) => this.landed.some((t) => t.notes.includes(n)))) return { state: "not-landed" } as const;
    if (!this.history) return { state: "unclear" } as const;
    const tx = this.landed.find((t) => t.notes.some((n) => notes.includes(n)))!;
    return tx.outputs.some((o) => outputs.includes(o)) ? ({ state: "landed", txHash: tx.hash } as const) : ({ state: "dead" } as const);
  }
}

export class MemoryStore implements Store {
  journal: Journal = [];
  broken = false;
  async load() {
    return this.journal;
  }
  async save(journal: Journal) {
    if (this.broken) throw new Error("disk full");
    this.journal = journal;
  }
}

export const newWallet = () => Wallet.open(createUserKeyring(crypto.getRandomValues(new Uint8Array(32))));

export async function setup(fake: Fake, options: Partial<PayerOptions> = {}) {
  const clock = { now: Date.UTC(2027, 0, 1) };
  const wallet = await newWallet(), store = new MemoryStore(), backend = new Backend({ url: fake.url }), indexer = new Indexer({ url: fake.url });
  const payer = new Payer({ wallet, store, backend, indexer, chain: fake, maxFee: 10n ** 18n, now: () => clock.now, ...options });
  const held = async (w: Wallet, token: Token = "USDC") => (await w.notes(indexer)).filter((n) => n.token === token).reduce((s, n) => s + n.quantity, 0n);
  return { wallet, store, backend, indexer, payer, clock, held, keys: extractUserPublicKeys(wallet.keyring) };
}
