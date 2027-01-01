#!/usr/bin/env node
// The agent and the owner's controls, from a terminal. `npm run agent -- help`

import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Backend, BnbChain, Indexer, startSdk, Wallet, type Service } from "@scrip/anoma";
import { printable, toDay, type Repeat, type Token } from "@scrip/core";
import { formatUnits, isAddress, parseUnits } from "viem";
import { openAlerts } from "./alerts.ts";
import { deriveKeys } from "./keys.ts";
import * as owner from "./owner.ts";
import { Agent } from "./round.ts";
import type { Report, State } from "./records.ts";
import { Vault } from "./state.ts";
import { tell } from "./telegram.ts";
import { BnbTreasury } from "./treasury.ts";

const HELP = `Scrip's agent. Nothing is sent without --live.

Setup
  secret                                   make a new secret; keep it safe, it controls the money
  address                                  where to send the agent money, and its Pay Address

Payees and payments
  payee <id> <name> <pay-address>          add a payee, or change one
  block <payee> | unblock <payee>
  add <id> <payee> <amount> <USDC|USDT> <once|weekly|biweekly|monthly|yearly> <first date>
      [--until <date> | --times <n>] [--critical] [--label <text>] [--memo <invoice text>]
  review <payment>                         what you would approve, and what to check first
  approve <payment> --yes                  let it run on its own
  amount <payment> <amount>                change it; needs a new approval
  answer <payment> <reference> <approve|reject>   decide one date
  skip <payment> <reference>
  pause [payment] | resume [payment]       without a name: everything
  cancel <payment>

Limits
  limits [--payment <n>] [--daily <n>] [--fee <n>] [--round <n>] [--lead <days>] [--hours <from>-<to>]

Running
  status                                   what the last round saw
  run [--once] [--live]                    look for due payments; with --live, pay them

Settings are environment variables: SCRIP_SECRET, SCRIP_DB, SCRIP_ALLOWANCE, BSC_RPC_URL,
ANOMA_BACKEND_URL, ANOMA_INDEXER_URL, ANOMA_HEADERS (JSON, for access keys).`;

const env = (name: string) => process.env[name] || undefined;
const need = (name: string) => env(name) ?? stop(`set ${name} first`);
const stop = (message: string): never => {
  throw new Error(message);
};
const money = (s: string | undefined): bigint => (s && /^\d{1,12}(\.\d{1,6})?$/.test(s) ? parseUnits(s, 18) : stop(`"${s ?? ""}" is not an amount`));
const show = (n: bigint) => formatUnits(n, 18);

const { values: flag, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    yes: { type: "boolean" }, live: { type: "boolean" }, once: { type: "boolean" }, critical: { type: "boolean" },
    until: { type: "string" }, times: { type: "string" }, label: { type: "string" }, memo: { type: "string" },
    payment: { type: "string" }, daily: { type: "string" }, fee: { type: "string" }, round: { type: "string" }, lead: { type: "string" }, hours: { type: "string" },
  },
});
const [command = "help", ...args] = positionals;
const arg = (i: number, what: string) => args[i] ?? stop(`missing: ${what}`);

function printReport(s: State, r: Report): void {
  const name = (id: string) => printable(s.payees.find((p) => p.id === id)?.name ?? id);
  console.log(`${new Date(r.at).toISOString().slice(0, 16)} UTC${r.live ? "" : ", preview: nothing was sent"}`);
  for (const d of r.decisions) console.log(`  ${d.action.toUpperCase().padEnd(6)} ${name(d.payeeId)}, ${show(d.amount)} ${d.token}, ${d.ref}\n         ${d.reasons.join("\n         ")}`);
  if (!r.decisions.length) console.log("  nothing is due");
  for (const c of r.concerns) console.log(`  NOTE   ${printable(c)}`);
  for (const x of r.short) console.log(`  SHORT  ${show(x.missing)} ${x.token} missing for the next 14 days; it runs out on ${x.on}`);
}

async function main(): Promise<void> {
  if (command === "help") return console.log(HELP);
  if (command === "secret") return console.log(randomBytes(32).toString("hex"));

  const keys = deriveKeys(need("SCRIP_SECRET"));
  await startSdk();
  const vault = new Vault(env("SCRIP_DB") ?? "scrip.db", keys.state);
  const change = (f: (s: State) => void) => {
    vault.update(f);
    console.log("done");
  };
  try {
    switch (command) {
      case "address": {
        const wallet = await Wallet.open(keys.keyring());
        console.log(`BNB wallet, for USDC, USDT and a little BNB for fees:\n  ${keys.account.address}\nPay Address, for private money:\n  ${wallet.payAddress}`);
        return;
      }
      case "payee": return change((s) => owner.savePayee(s, { id: arg(0, "id"), name: arg(1, "name"), address: arg(2, "Pay Address") }));
      case "block": case "unblock": return change((s) => owner.blockPayee(s, arg(0, "payee"), command === "block"));
      case "add": {
        const token = arg(3, "USDC or USDT"), repeat = arg(4, "how often");
        if (!["USDC", "USDT"].includes(token)) stop("the token must be USDC or USDT");
        if (!["once", "weekly", "biweekly", "monthly", "yearly"].includes(repeat)) stop("repeat must be once, weekly, biweekly, monthly or yearly");
        if (flag.until && flag.times) stop("use --until or --times, not both");
        return change((s) => owner.addSchedule(s, {
          id: arg(0, "id"), payeeId: arg(1, "payee"), amount: money(args[2]), token: token as Token, repeat: repeat as Repeat, start: arg(5, "first date"), label: flag.label ?? arg(0, "id"),
          ...(flag.until ? { end: { on: flag.until } } : flag.times ? { end: { after: Number(flag.times) } } : {}), ...(flag.critical ? { critical: true } : {}), ...(flag.memo ? { memo: flag.memo } : {}),
        }));
      }
      case "review": case "approve": {
        const r = owner.review(vault.load(), arg(0, "payment"));
        const end = !r.schedule.end ? "no end" : "on" in r.schedule.end ? `until ${r.schedule.end.on}` : `${r.schedule.end.after} payments`;
        console.log(`${printable(r.payee.name)}, ${show(r.schedule.amount)} ${r.schedule.token}, ${r.schedule.repeat} from ${r.schedule.start}, ${end}\n  to ${r.payee.address}`);
        for (const w of r.warnings) console.log(`  CHECK  ${w}`);
        if (command === "review") return;
        if (!flag.yes) return console.log("Not approved yet. If this is right, run it again with --yes.");
        return change((s) => owner.approve(s, r.schedule.id, r.terms));
      }
      case "amount": return change((s) => owner.setAmount(s, arg(0, "payment"), money(args[1])));
      case "answer": {
        const reply = arg(2, "approve or reject");
        if (reply !== "approve" && reply !== "reject") return stop("answer approve or reject");
        return change((s) => owner.answer(s, arg(1, "reference"), arg(0, "payment"), reply, owner.review(s, arg(0, "payment")).terms));
      }
      case "skip": return change((s) => owner.skip(s, arg(0, "payment"), arg(1, "reference")));
      case "pause": case "resume": return change((s) => owner.pause(s, args[0], command === "pause"));
      case "cancel": return change((s) => owner.cancel(s, arg(0, "payment")));
      case "limits": {
        const hours = flag.hours?.match(/^(\d{1,2})-(\d{1,2})$/) ?? (flag.hours ? stop("--hours looks like 8-18") : undefined);
        vault.update((s) => owner.setLimits(s, {
          ...(flag.payment ? { perPaymentCap: money(flag.payment) } : {}), ...(flag.daily ? { dailyCap: money(flag.daily) } : {}), ...(flag.fee ? { maxFee: money(flag.fee) } : {}),
          ...(flag.round ? { roundTo: money(flag.round) } : {}), ...(flag.lead ? { leadDays: Number(flag.lead) } : {}), ...(hours ? { sendFrom: Number(hours[1]), sendTo: Number(hours[2]) } : {}),
        }));
        const { policy: p, settings: t } = vault.load();
        return console.log(`one payment: ${show(p.perPaymentCap)}\nall payments in 24 hours: ${show(p.dailyCap)}\nfee for one transfer: ${show(t.maxFee)}\nmoney moves in multiples of ${show(t.roundTo)}, ${t.leadDays} days ahead\npayments go out between ${t.sendFrom}:00 and ${t.sendTo}:00 UTC`);
      }
      case "status": {
        const s = vault.load();
        if (!s.report) return console.log("the agent has not run yet");
        printReport(s, s.report);
        for (const u of s.report.upcoming) console.log(`  NEXT   ${u.due}  ${show(u.amount)}  ${u.ref}`);
        const settled = s.journal.filter((t) => t.status === "settled").slice(-5);
        for (const t of settled) console.log(`  PAID   ${toDay(t.createdAt)}  ${t.items.map((i) => i.ref).join(", ")}  ${t.txHash}`);
        return;
      }
      case "run": return await run(vault, keys, Boolean(flag.live), Boolean(flag.once));
      default: stop(`unknown command ${command}; try help`);
    }
  } finally {
    vault.close();
  }
}

async function run(vault: Vault, keys: ReturnType<typeof deriveKeys>, live: boolean, once: boolean): Promise<void> {
  const rpc = need("BSC_RPC_URL"), allowance = env("SCRIP_ALLOWANCE");
  if (allowance && !isAddress(allowance)) return stop("SCRIP_ALLOWANCE is not an address");
  const headers = env("ANOMA_HEADERS") ? (JSON.parse(env("ANOMA_HEADERS")!) as Record<string, string>) : undefined;
  const service = (url: string): Service => ({ url, ...(headers ? { headers } : {}) });
  vault.becomeRunner();
  const agent = new Agent({
    vault,
    wallet: await Wallet.open(keys.keyring()),
    backend: new Backend(service(need("ANOMA_BACKEND_URL"))),
    indexer: new Indexer(service(need("ANOMA_INDEXER_URL"))),
    chain: new BnbChain(rpc),
    treasury: new BnbTreasury(rpc, keys.account, allowance as `0x${string}` | undefined),
    account: keys.account,
    timingKey: keys.timing,
  });

  const alert = async () => {
    const now = Date.now(), failed = live && (await tell(vault, openAlerts(vault.load(), now), now));
    if (failed) console.log(`an alert did not reach you: ${failed}`);
  };

  if (once) {
    const report = await agent.round({ live });
    await alert();
    return printReport(vault.load(), report);
  }
  const quit = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => quit.abort());
  while (!quit.signal.aborted) {
    const r = await agent.round({ live });
    // Logs may be kept by whoever hosts this, so they hold counts only. `status` has the details.
    const count = (action: string) => r.decisions.filter((d) => d.action === action).length;
    console.log(`${new Date(r.at).toISOString()} ${live ? "live" : "preview"}: ${count("pay")} to pay, ${count("ask")} to ask you, ${r.concerns.length} notes`);
    await alert();
    const busy = vault.load().journal.some((t) => t.status === "sent");
    await sleep(busy ? 60_000 : 5 * 60_000, undefined, { signal: quit.signal }).catch(() => {});
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
