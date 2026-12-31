// A month of Scrip's decisions on made-up data. Sends nothing, needs no keys.
// Run: npm run demo

import { addDays, toDay } from "./dates.ts";
import { decideRound } from "./decide.ts";
import { ada, approved, at, north, round, schedule, usd } from "./fixtures.ts";
import { forecast } from "./forecast.ts";
import { markFailed, markSent, markSettled, notesToReuse, prepare, type Journal } from "./journal.ts";
import type { Payee, Token } from "./types.ts";

const money = (n: bigint) => (Number(n / 10n ** 16n) / 100).toFixed(2);
const fake: Payee = { id: "fake", name: "Northwlnd Hosting", address: "pay-address-unknown" };
const payees = [ada, north, fake];
const schedules = [
  approved(schedule({ id: "ada-weekly", label: "Ada, weekly pay", amount: usd(250), repeat: "weekly", start: "2027-01-08" }), ada),
  approved(schedule({ id: "hosting", payeeId: "north", label: "Hosting", amount: usd(80), start: "2027-01-31" }), north),
  schedule({ id: "new-bill", payeeId: "fake", label: "Hosting, new account", amount: usd(80), repeat: "once", start: "2027-01-12" }),
];

let journal: Journal = [];
let balance = usd(1200);
let id = 0;
let failOnce = true;
const asked = new Set<string>();
console.log("Scrip demo: made-up people, made-up money, nothing is sent.\n");

for (let day = "2027-01-08"; day <= "2027-02-07"; day = addDays(day, 1)) {
  const spendable: Record<Token, bigint> = { USDC: balance, USDT: 0n };
  const x = round({ now: at(day), payees, schedules, journal, spendable });
  for (const d of decideRound(x)) {
    const who = `${payees.find((p) => p.id === d.payeeId)?.name}, ${money(d.amount)} ${d.token}`;
    if (d.action !== "pay") {
      if (!asked.has(d.ref)) console.log(`${day}  ${d.action.toUpperCase().padEnd(6)} ${who}\n              ${d.reasons.join("\n              ")}`);
      asked.add(d.ref);
      continue;
    }
    const [earlier] = notesToReuse(journal, [d.ref]);
    const t = `t${++id}`;
    journal = markSent(prepare(journal, { id: t, items: [d], notes: earlier ?? [`note-${id}`], now: x.now }), t);
    if (d.ref === "ada-weekly:2027-01-15" && failOnce) {
      failOnce = false;
      journal = markFailed(journal, t, "no answer from the network");
      console.log(`${day}  FAILED ${who}: no answer. The retry must spend the same private note, so both can never land.`);
      continue;
    }
    journal = markSettled(journal, t, "0xdemo");
    balance -= d.amount;
    console.log(`${day}  PAID   ${who} (${d.ref})${earlier ? ", retried with the same note" : ""}`);
  }
  if (day === "2027-01-23") {
    const f = forecast({ ...x, journal, spendable: { USDC: balance, USDT: 0n } }, "USDC");
    console.log(`${toDay(x.now)}  AHEAD  ${money(f.total)} USDC due in 14 days, ${money(balance)} available${f.short ? `. Short by ${money(f.short.missing)} on ${f.short.on}` : ""}`);
  }
}
