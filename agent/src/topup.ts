// Moves money into the private balance before it is needed, in round amounts.

import { randomUUID } from "node:crypto";
import { forecast, terms, toDay, type Token } from "@scrip/core";
import { buildDeposit, type Backend, type Indexer, type Wallet } from "@scrip/anoma";
import type { LocalAccount } from "viem";
import { CONCERNS, type DepositRecord, type State } from "./records.ts";
import type { Vault } from "./state.ts";
import { LOW_GAS, type Treasury } from "./treasury.ts";

const PERMIT_SECONDS = 30 * 60;
/** A deposit that is on chain should show up in the private balance well within this. */
const ARRIVAL_MS = 60 * 60_000;
/** Less than this is not worth a transaction. Otherwise anyone could keep the agent busy by sending it dust. */
const CRUMBS = 10n ** 18n;

export interface TopUp {
  vault: Vault;
  wallet: Wallet;
  backend: Backend;
  indexer: Indexer;
  treasury: Treasury;
  account: LocalAccount;
  now: () => number;
}

/** Finds out what became of earlier deposits. An unused permit past its deadline can never land, so there is no doubt left. */
export async function settleDeposits({ vault, treasury }: TopUp): Promise<void> {
  for (const d of vault.load().deposits.filter((x) => x.status === "sent")) {
    const { used, asOf } = await treasury.permit(d.nonce);
    const status = used ? "landed" : asOf > d.deadline ? "expired" : "sent";
    if (status !== "sent") vault.update((s) => void (s.deposits.find((x) => x.id === d.id)!.status = status));
  }
}

/** Deposits that are on their way: not in the private balance yet, and never seen there. */
export async function arriving({ vault, wallet, indexer }: TopUp): Promise<DepositRecord[]> {
  const { deposits, journal } = vault.load();
  const open = deposits.filter((d) => d.status !== "expired" && !journal.some((t) => t.notes.includes(d.note)));
  if (!open.length) return [];
  const seen = new Set((await wallet.notes(indexer)).map((n) => n.nullifier));
  return open.filter((d) => !seen.has(d.note));
}

const sum = (ds: readonly DepositRecord[], token: Token) => ds.filter((d) => d.token === token).reduce((s, d) => s + d.amount, 0n);

/** What payments in the next few days need, fees included. Ones you have not approved move no money. */
function needed(s: State, token: Token, now: number): bigint {
  const schedules = s.schedules.filter((x) =>
    s.payees.some((p) => {
      if (p.id !== x.payeeId) return false;
      const current = terms(x, p);
      return x.approvedTerms === current || Object.values(s.answers).some((a) => a.answer === "approve" && a.terms === current);
    }),
  );
  const { total, upcoming } = forecast({ ...s, now, schedules, spendable: { USDC: 0n, USDT: 0n } }, token, s.settings.leadDays);
  return total + s.settings.maxFee * BigInt(new Set(upcoming.map((u) => u.due)).size);
}

/** Adds to `concerns` what the owner should know. Skips a token whose change is still locked in a transfer, because its balance looks too low. */
export async function topUp(x: TopUp, free: Record<Token, bigint>, concerns: string[]): Promise<void> {
  const { vault, treasury, backend, now } = x;
  const coming = await arriving(x);
  for (const d of coming) if (d.status === "landed" && now() - d.createdAt > ARRIVAL_MS) concerns.push(`a deposit of ${d.token} is on chain but not in the private balance yet`);

  for (const token of ["USDC", "USDT"] as const) {
    const s = vault.load();
    if (s.policy.paused) break;
    if (coming.some((d) => d.token === token && d.status === "sent")) continue; // one at a time
    if (s.journal.some((t) => (t.status === "sent" || t.status === "prepared") && t.items[0]?.token === token)) continue;
    const missing = needed(s, token, now()) - free[token] - sum(coming, token);
    if (missing <= 0n) continue;

    const { roundTo } = s.settings;
    const round = (n: bigint) => ((n + roundTo - 1n) / roundTo) * roundTo;
    const want = round(missing);
    if (await treasury.busy()) {
      concerns.push("an earlier BNB Chain transaction is still waiting, so no money is moved yet");
      break;
    }
    if ((await treasury.gas()) < LOW_GAS) concerns.push(`${CONCERNS.gas} for network fees`);
    let have = await treasury.wallet(token);
    if (have < want) {
      const left = await treasury.available(token);
      const gap = round(want - have);
      // Round amounts hide the real total. When there is less left than that, all of it goes: how much is left is public anyway.
      const draw = gap < left ? gap : left;
      if (draw >= CRUMBS) {
        await treasury.draw(token, draw);
        have += draw;
      }
    }
    const amount = have < want ? have : want;
    if (amount < missing) concerns.push(`${CONCERNS.allowance} the ${token} payments due by ${toDay(now() + s.settings.leadDays * 86_400_000)}`);
    if (amount < CRUMBS) continue;

    await treasury.allowPermit2(token, amount);
    const id = randomUUID();
    const deadline = Math.floor(now() / 1000) + PERMIT_SECONDS;
    const deposit = await buildDeposit({ id, token, amount, account: x.account, keyring: x.wallet.keyring, deadline });
    vault.update((st) => void st.deposits.push({ id, token, amount, nonce: deposit.permit.nonce, deadline, note: deposit.note, createdAt: now(), status: "sent" }));
    await backend.submit(deposit.parameters); // whatever happens now, the permit's nonce will tell
    break; // the other token can wait a minute: some hosts allow few calls in one round
  }
}
