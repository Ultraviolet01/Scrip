// The allowance contract in one place: how to talk to it, and how to say in plain words what it
// allows. No disk or network access, so the dashboard uses it in a browser too.

import { BNB } from "@scrip/anoma/bnb";
import type { Token } from "@scrip/core";
import { decodeErrorResult, encodeFunctionData, formatUnits, parseAbi, type Address, type Hex } from "viem";
import type { Allowance, AllowanceLimit } from "./records.ts";

export const allowanceAbi = parseAbi([
  "function draw(address token, uint256 amount)",
  "function available(address token) view returns (uint256)",
  "function agent() view returns (address)",
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
  "function limits(address token) view returns (uint192 cap, uint32 window, uint32 until)",
  "function setLimit(address token, uint192 cap, uint32 window, uint32 until)",
  "function setAgent(address agent)",
  "function setPaused(bool paused)",
  "function withdraw(address token, address to, uint256 amount)",
  "error NotAgent()", "error IsPaused()", "error LimitExpired()", "error OverLimit(uint256 asked, uint256 left)", "error TooManyDraws()",
  "error AgentIsOwner()", "error BadWindow()", "error BadExpiry()", "error OwnableUnauthorizedAccount(address account)",
]);

export const HOUR = 3600, DAY = 24 * HOUR;
/** The shortest and longest window the contract takes. */
export const WINDOWS = { least: HOUR, most: 31 * DAY } as const;
const MOST = { cap: 2n ** 192n, until: 2 ** 32 };

/** Something only the contract's owner can do, signed by their own wallet. */
export type ContractChange =
  | { do: "limit"; token: Token; limit: AllowanceLimit }
  | { do: "lock"; locked: boolean }
  /** Which key may take money. */
  | { do: "key"; agent: string }
  /** Money goes back to the owner's wallet, and nowhere else. */
  | { do: "take back"; token: Token; amount: bigint };

/** What the owner's wallet is asked to sign. */
export function changeData(c: ContractChange, owner: Address): Hex {
  switch (c.do) {
    case "limit": {
      const { cap, window, until } = c.limit;
      if (cap < 0n || cap >= MOST.cap) throw new Error("that limit is too high");
      if (!Number.isInteger(window) || window < WINDOWS.least || window > WINDOWS.most) throw new Error("the limit has to be for 1 hour to 31 days");
      if (!Number.isInteger(until) || until < 0 || until >= MOST.until) throw new Error("that end date is too far away");
      return encodeFunctionData({ abi: allowanceAbi, functionName: "setLimit", args: [BNB.tokens[c.token], cap, window, until] });
    }
    case "lock": return encodeFunctionData({ abi: allowanceAbi, functionName: "setPaused", args: [c.locked] });
    case "key": return encodeFunctionData({ abi: allowanceAbi, functionName: "setAgent", args: [c.agent as Address] });
    case "take back":
      if (c.amount <= 0n) throw new Error("type how much to take back");
      return encodeFunctionData({ abi: allowanceAbi, functionName: "withdraw", args: [BNB.tokens[c.token], owner, c.amount] });
  }
}

const REFUSALS: Record<string, string> = {
  OwnableUnauthorizedAccount: "only the wallet that owns this contract can do that",
  AgentIsOwner: "Scrip's own wallet owns this contract, so a limit on it would mean nothing. Move the contract to your own wallet first",
  BadWindow: "the limit has to be for 1 hour to 31 days",
  BadExpiry: "that end date has already passed",
  ERC20InsufficientBalance: "there is not that much in the contract",
};
const revertAbi = [...allowanceAbi, ...parseAbi(["error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)"])];

/** Why the contract said no, if this is its answer. */
export function refusal(data: Hex): string | undefined {
  try {
    const { errorName, args } = decodeErrorResult({ abi: revertAbi, data });
    // USDC and USDT on BNB Chain answer with a sentence instead of a named error.
    if ((errorName as string) === "Error") return /exceeds balance/i.test(String(args?.[0])) ? REFUSALS["ERC20InsufficientBalance"] : undefined;
    return REFUSALS[errorName];
  } catch {
    return undefined;
  }
}

export const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** "7 days", "1 hour". */
export function span(seconds: number): string {
  if (seconds === DAY) return "24 hours";
  const [n, unit] = seconds % DAY === 0 ? [seconds / DAY, "day"] : seconds % HOUR === 0 ? [seconds / HOUR, "hour"] : [Math.round(seconds / 60), "minute"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** The last day, in UTC, on which money can still be taken. */
export const lastDay = (until: number): string => new Date(until * 1000 - 1).toISOString().slice(0, 10);

export const isOver = (l: AllowanceLimit, now: number): boolean => l.until !== 0 && now >= l.until * 1000;

/** What changed in the contract since the last look, for the owner's list of changes. */
export function differences(was: Allowance, is: Allowance): string[] {
  const out: string[] = [];
  for (const token of ["USDC", "USDT"] as const) {
    const a = was.limits[token], b = is.limits[token];
    if (a.cap === b.cap && a.window === b.window && a.until === b.until) continue;
    out.push(`The contract now lets Scrip take ${b.cap ? `up to ${formatUnits(b.cap, 18)} ${token} in any ${span(b.window)}${b.until ? `, until ${lastDay(b.until)}` : ""}` : `no ${token}`}`);
  }
  if (was.locked !== is.locked) out.push(is.locked ? "The contract was locked: Scrip can take nothing from it" : "The contract was unlocked");
  if (!sameAddress(was.agent, is.agent)) out.push("The contract now lets a different key take money");
  if (!sameAddress(was.owner, is.owner)) out.push("The contract has a new owner");
  return out;
}
