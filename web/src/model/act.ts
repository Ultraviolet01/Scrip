// What the dashboard can ask for. Requests come from a browser, so every field is checked here.

import { toDay, type Repeat, type Token } from "@scrip/core";
import * as owner from "@scrip/agent/owner";
import type { State } from "@scrip/agent/records";
import { parseUnits } from "viem";
import { MAX_TEXT } from "./read.ts";

export interface NewPayment {
  /** One of your payees, or a new one. */
  payee: string | { name: string; address: string };
  label: string;
  amount: string;
  token: string;
  repeat: string;
  start: string;
  end?: { on: string } | { after: number };
  critical?: boolean;
  memo?: string;
}

export type Action =
  | ({ do: "add" } & NewPayment)
  | { do: "approve"; id: string; terms: string }
  | { do: "answer"; id: string; ref: string; reply: "approve" | "reject"; terms: string }
  | { do: "amount"; id: string; amount: string }
  | { do: "skip"; id: string; ref: string }
  | { do: "pause"; id?: string; paused: boolean }
  | { do: "cancel"; id: string }
  | { do: "payee"; id?: string; name: string; address: string }
  | { do: "block"; id: string; blocked: boolean }
  | { do: "company"; name: string }
  | { do: "limits"; perPayment: string; perDay: string; maxFee: string; roundTo: string; leadDays: number; sendFrom: number; sendTo: number };

const wrong = (message: string): never => {
  throw new Error(message);
};
const text = (v: unknown, what: string, max: number): string => (typeof v === "string" && v.length <= max ? v.trim() : wrong(`${what} is missing or too long`));
const yes = (v: unknown, what: string): boolean => (typeof v === "boolean" ? v : wrong(`${what} must be yes or no`));
const whole = (v: unknown, what: string): number => (typeof v === "number" && Number.isInteger(v) ? v : wrong(`${what} must be a whole number`));
const oneOf = <T extends string>(v: unknown, options: readonly T[], what: string): T => (options as readonly unknown[]).includes(v) ? (v as T) : wrong(`choose ${what}`);
export const money = (v: unknown, what = "the amount"): bigint => {
  const s = typeof v === "string" ? v.trim().replace(/,(?=\d{3}(\D|$))/g, "") : "";
  return /^\d{1,12}(\.\d{1,6})?$/.test(s) ? parseUnits(s, 18) : wrong(`${what} should be a number like 250 or 99.50`);
};

/** A readable id that was never used before. */
function newId(name: string, taken: string[]): string {
  const base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 32).replace(/-+$/, "") || "item";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** Makes one change, or throws with a reason and changes nothing the caller should keep. Returns the id of what it added. */
export function act(s: State, request: unknown, now: number): string | undefined {
  if (!request || typeof request !== "object") return wrong("nothing was asked");
  const a = request as Record<string, unknown>;
  const id = () => text(a["id"], "the id", 60);
  const terms = () => text(a["terms"], "what you saw", 2000);
  const person = (p: Record<string, unknown>) => ({ name: text(p["name"], "the name", 80), address: text(p["address"], "the Pay Address", 300) });
  const addPayee = (p: Record<string, unknown>) => {
    const { name, address } = person(p);
    const payeeId = newId(name, s.payees.map((x) => x.id));
    owner.savePayee(s, { id: payeeId, name, address }, now);
    return payeeId;
  };

  switch (a["do"]) {
    case "add": {
      const amount = money(a["amount"]);
      const label = text(a["label"], "what it is for", 80) || wrong("say what the payment is for");
      const repeat = oneOf<Repeat>(a["repeat"], ["once", "weekly", "biweekly", "monthly", "yearly"], "how often to pay");
      const start = text(a["start"], "the first date", 10);
      if (start < toDay(now)) wrong("the first date has passed; choose today or later");
      const e = a["end"] as Record<string, unknown> | undefined;
      const end = !e || repeat === "once" ? undefined : "on" in e ? { on: text(e["on"], "the end date", 10) } : { after: whole(e["after"], "the number of payments") };
      const memo = a["memo"] === undefined ? "" : text(a["memo"], "the invoice text", MAX_TEXT);
      const p = a["payee"];
      const payeeId = p && typeof p === "object" ? addPayee(p as Record<string, unknown>) : text(p, "the payee", 60);
      const scheduleId = newId(`${payeeId}-${label}`, s.schedules.map((x) => x.id));
      owner.addSchedule(s, {
        id: scheduleId, payeeId, label, amount, token: oneOf<Token>(a["token"], ["USDC", "USDT"], "USDC or USDT"), repeat, start,
        ...(end ? { end } : {}), ...(a["critical"] === true ? { critical: true } : {}), ...(memo ? { memo } : {}),
      }, now);
      return scheduleId;
    }
    case "approve": return void owner.approve(s, id(), terms(), now);
    case "answer": return void owner.answer(s, text(a["ref"], "the date", 80), id(), oneOf(a["reply"], ["approve", "reject"], "approve or reject"), terms(), now);
    case "amount": return void owner.setAmount(s, id(), money(a["amount"]), now);
    case "skip": return void owner.skip(s, id(), text(a["ref"], "the date", 80), now);
    case "pause": return void owner.pause(s, a["id"] === undefined ? undefined : id(), yes(a["paused"], "paused"), now);
    case "cancel": return void owner.cancel(s, id(), now);
    case "payee": {
      if (a["id"] === undefined) return addPayee(a);
      if (!s.payees.some((x) => x.id === a["id"])) wrong("that payee is not on your list");
      return void owner.savePayee(s, { id: id(), ...person(a) }, now);
    }
    case "block": return void owner.blockPayee(s, id(), yes(a["blocked"], "blocked"), now);
    case "company": return void owner.setCompany(s, text(a["name"], "the company name", 40), now);
    case "limits": return void owner.setLimits(s, {
      perPaymentCap: money(a["perPayment"], "the limit for one payment"), dailyCap: money(a["perDay"], "the limit for 24 hours"), maxFee: money(a["maxFee"], "the highest fee"), roundTo: money(a["roundTo"], "the rounding"),
      leadDays: whole(a["leadDays"], "days ahead"), sendFrom: whole(a["sendFrom"], "the first hour"), sendTo: whole(a["sendTo"], "the last hour"),
    }, now);
    default: return wrong("unknown request");
  }
}
