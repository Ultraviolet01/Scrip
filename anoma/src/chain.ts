// Asks BNB Chain itself what happened to a transfer. Read-only.
//
// The RPC provider sees which notes are asked about, so a company that wants
// that private too should use its own node.

import { createPublicClient, http, isAddressEqual, parseAbi, parseAbiItem, parseEventLogs, type Hex, type PublicClient } from "viem";
import { bsc } from "viem/chains";
import { BNB } from "./bnb.ts";

const abi = parseAbi(["function isNullifierContained(bytes32) view returns (bool)"]);
const executed = parseAbiItem("event ActionExecuted(bytes32 actionTreeRoot, bytes32[] nullifiers, bytes32[] consumedLogicRefs, bytes32[] commitments, bytes32[] createdLogicRefs)");

/** Public nodes limit one search to a few thousand blocks. */
const CHUNK = 5_000n;
const MAX_CHUNKS = 60;
/** BNB Chain makes a block about every 0.45 seconds. Assuming fewer makes the search start early enough. */
const SECONDS_PER_BLOCK = 0.4;

export type Outcome =
  /** This very transfer is on chain. */
  | { state: "landed"; txHash: Hex }
  /** One of its notes is unspent, so it is not on chain. It may still get there. */
  | { state: "not-landed" }
  /** A different transfer spent one of its notes, so it never will land. */
  | { state: "dead" }
  /** Its notes are spent, but the transfer that spent them was not found. */
  | { state: "unclear" };

export interface Chain {
  outcome(t: { notes: Hex[]; outputs: Hex[]; since: number; txHash?: Hex }): Promise<Outcome>;
}

export class BnbChain implements Chain {
  readonly client: PublicClient;
  constructor(rpcUrl: string) {
    this.client = createPublicClient({ chain: bsc, transport: http(rpcUrl) }) as PublicClient;
  }

  /**
   * "Dead" allows a retry with other notes, so a wrong answer could pay twice.
   * It is only given after finding the transfer that did spend the note, never
   * because a search came back empty. The sender's signature covers every note a
   * transfer creates, so ours cannot appear on chain with different outputs.
   */
  async outcome({ notes, outputs, since, txHash }: { notes: Hex[]; outputs: Hex[]; since: number; txHash?: Hex }): Promise<Outcome> {
    const head = (await this.client.getBlock({ blockTag: "finalized" })).number;
    const spent = await Promise.all(
      notes.map((note) => this.client.readContract({ address: BNB.adapter, abi, functionName: "isNullifierContained", args: [note], blockNumber: head })),
    );
    // A transfer spends all its notes or none.
    if (!spent.every(Boolean)) {
      return { state: "not-landed" };
    }

    const judge = (actions: { transactionHash: Hex; args: { nullifiers: readonly Hex[]; commitments: readonly Hex[] } }[]): Outcome | undefined => {
      const spender = actions.find((a) => a.args.nullifiers.some((n) => notes.includes(n)));
      if (!spender) return undefined;
      return spender.args.commitments.some((c) => outputs.includes(c)) ? { state: "landed", txHash: spender.transactionHash } : { state: "dead" };
    };

    if (txHash) {
      const receipt = await this.client.getTransactionReceipt({ hash: txHash }).catch(() => undefined);
      if (receipt && receipt.blockNumber <= head) {
        const found = judge(parseEventLogs({ abi: [executed], logs: receipt.logs.filter((l) => isAddressEqual(l.address, BNB.adapter)) }));
        if (found) return found;
      }
    }
    const back = BigInt(Math.ceil((Math.max(0, Date.now() - since) / 1000 + 120) / SECONDS_PER_BLOCK));
    const from = head > back ? head - back : 0n;
    let to = head;
    for (let i = 0; i < MAX_CHUNKS && to >= from; i++) {
      const start = to - from >= CHUNK ? to - CHUNK + 1n : from;
      try {
        const found = judge(await this.client.getLogs({ address: BNB.adapter, event: executed, strict: true, fromBlock: start, toBlock: to }));
        if (found) return found;
      } catch {
        break; // most free nodes keep only recent history
      }
      to = start - 1n;
    }
    return { state: "unclear" };
  }
}
