// The record of what was sent, and the guard against paying twice.
//
// AnomaPay's contract refuses a private note that was already spent. So two
// attempts at one payment cannot both land as long as they spend a note in
// common. That holds even when an attempt looked like it failed but did not,
// which is the case a plain "already paid?" flag gets wrong.
//
// Save the journal after `prepare` and before anything is sent.

import type { Day, Token } from "./types.ts";

export interface Item {
  ref: string;
  scheduleId: string;
  payeeId: string;
  address: string;
  amount: bigint;
  token: Token;
  due: Day;
  /** The owner approved this one payment, so it does not count towards the agent's own daily cap. */
  ownerApproved: boolean;
}

export interface Transfer {
  id: string;
  /** Payments settled together: all or none. */
  items: Item[];
  /** Nullifiers of the private notes this transfer spends. Never changed once set. */
  notes: string[];
  /** Tags of the notes it creates. Seeing one on chain proves that this very attempt landed. */
  outputs: string[];
  status: "prepared" | "sent" | "settled" | "failed";
  createdAt: number;
  attempts: number;
  /** The proving service's id for it. */
  requestId?: string;
  /** Something else spent one of its notes, so it can never land. */
  dead?: boolean;
  txHash?: string;
  error?: string;
}

export type Journal = readonly Transfer[];

const inFlight = (t: Transfer) => t.status === "prepared" || t.status === "sent";
const has = (t: Transfer, ref: string) => t.items.some((i) => i.ref === ref);
const share = (a: readonly string[], b: readonly string[]) => a.some((x) => b.includes(x));

export type RefState = "open" | "in-flight" | "settled";

export function refState(journal: Journal, ref: string): RefState {
  const mine = journal.filter((t) => has(t, ref));
  if (mine.some((t) => t.status === "settled")) return "settled";
  return mine.some(inFlight) ? "in-flight" : "open";
}

export const failures = (journal: Journal, ref: string): number => journal.filter((t) => t.status === "failed" && has(t, ref)).length;

/** Transfers whose outcome can still change: in flight, or failed but able to land. */
export function unresolved(journal: Journal): Transfer[] {
  const spent = journal.filter((t) => t.status === "settled").flatMap((t) => t.notes);
  return journal.filter((t) => inFlight(t) || (t.status === "failed" && !t.dead && !share(t.notes, spent)));
}

/** Failed attempts at a payment that could still land, because none of their notes is known to be spent. */
const liveFailures = (journal: Journal, ref: string): Transfer[] => unresolved(journal).filter((t) => t.status === "failed" && has(t, ref));

/** For each earlier attempt that could still land, the notes to pick from: a new attempt must spend one of each. */
export const notesToReuse = (journal: Journal, refs: string[]): string[][] =>
  [...new Set(refs.flatMap((r) => liveFailures(journal, r)))].map((t) => t.notes);

/** Records a transfer before it is sent. Throws if it could pay anything twice. */
export function prepare(journal: Journal, t: { id: string; items: Item[]; notes: string[]; outputs?: string[]; now: number }): Journal {
  const refs = t.items.map((i) => i.ref);
  if (!refs.length) throw new Error("a transfer needs at least one payment");
  if (!t.notes.length) throw new Error("a transfer must spend at least one note");
  if (new Set(refs).size !== refs.length) throw new Error("the same payment is in this transfer twice");
  if (new Set(t.notes).size !== t.notes.length) throw new Error("the same note is in this transfer twice");
  if (new Set(t.items.map((i) => i.token)).size !== 1) throw new Error("one transfer pays in one token");
  if (journal.some((x) => x.id === t.id)) throw new Error(`transfer ${t.id} already exists`);
  for (const ref of refs) {
    const state = refState(journal, ref);
    if (state !== "open") throw new Error(`${ref} is already ${state}`);
  }
  const taken = journal.find((x) => (inFlight(x) || x.status === "settled") && share(x.notes, t.notes));
  if (taken) throw new Error(`a note is already used by transfer ${taken.id}`);
  if (notesToReuse(journal, refs).some((notes) => !share(notes, t.notes))) {
    throw new Error("an earlier attempt could still land; the new one must spend one of the same notes");
  }
  return [...journal, { id: t.id, items: t.items, notes: t.notes, outputs: t.outputs ?? [], status: "prepared", createdAt: t.now, attempts: 0 }];
}

function change(journal: Journal, id: string, allowed: Transfer["status"][], patch: (t: Transfer) => Partial<Transfer>): Journal {
  const t = journal.find((x) => x.id === id);
  if (!t) throw new Error(`no transfer ${id}`);
  if (!allowed.includes(t.status)) throw new Error(`transfer ${id} is ${t.status}`);
  return journal.map((x) => (x === t ? { ...x, ...patch(x) } : x));
}

/** Call just before each send. Sending again is safe: the notes are the same. */
export const markSent = (journal: Journal, id: string): Journal =>
  change(journal, id, ["prepared", "sent"], (t) => ({ status: "sent", attempts: t.attempts + 1 }));

export const recordRequest = (journal: Journal, id: string, requestId: string): Journal => change(journal, id, ["sent"], () => ({ requestId }));

/** For when the chain shows that one of its notes went to something else. */
export const markDead = (journal: Journal, id: string, error: string): Journal =>
  change(journal, id, ["prepared", "sent", "failed"], () => ({ status: "failed", dead: true, error }));

export const markFailed = (journal: Journal, id: string, error: string): Journal =>
  change(journal, id, ["prepared", "sent"], () => ({ status: "failed", error }));

/** It landed. A transfer that looked failed may still turn out to have landed; any rival for its notes is then dead. */
export function markSettled(journal: Journal, id: string, txHash: string): Journal {
  const done = change(journal, id, ["prepared", "sent", "failed"], () => ({ status: "settled", txHash }));
  const notes = done.find((t) => t.id === id)!.notes;
  const rival = done.find((t) => t.id !== id && t.status === "settled" && share(t.notes, notes));
  if (rival) throw new Error(`transfer ${rival.id} already spent a note of ${id}, so both cannot have landed`);
  return done.map((t) => (t.id !== id && inFlight(t) && share(t.notes, notes) ? { ...t, status: "failed" as const, error: `transfer ${id} spent its note` } : t));
}

/** What the agent paid on its own in the 24 hours before `now`. In-flight counts; failed does not. */
export const spentAlone = (journal: Journal, now: number): bigint =>
  journal
    .filter((t) => t.status !== "failed" && now - t.createdAt < 86_400_000)
    .flatMap((t) => t.items)
    .reduce((sum, i) => (i.ownerApproved ? sum : sum + i.amount), 0n);

/** Settled payments to one payee, oldest first. */
export const paidTo = (journal: Journal, payeeId: string): Item[] =>
  journal.filter((t) => t.status === "settled").sort((a, b) => a.createdAt - b.createdAt).flatMap((t) => t.items).filter((i) => i.payeeId === payeeId);
