// Connects the owner's Telegram bot, and watches whether the agent still runs.

import { randomBytes } from "node:crypto";
import { stoppedAlert, Telegram, tell, type Vault } from "@scrip/agent";
import { setAlerts } from "@scrip/agent/owner";

const CONNECT_MS = 15 * 60_000;
/** Looks in a row before the agent counts as stopped: after a computer wakes up, it needs a moment too. */
const LOOKS = 3;
export const LOOK_MS = 5 * 60_000;

export interface AlertDesk {
  /** Checks the bot, and gives the code that only its owner gets to send it. */
  connect(token: string): Promise<{ bot: string; code: string }>;
  /** Whether the owner has pressed Start by now. If so, alerts are on. */
  check(): Promise<boolean>;
  test(): Promise<void>;
  off(): void;
  /** To be called every LOOK_MS. */
  look(): Promise<void>;
}

export function alertDesk(vault: Vault, now: () => number, base?: string): AlertDesk {
  // Until the owner presses Start, the token is only in memory.
  let open: { token: string; bot: string; code: string; until: number } | undefined;
  let seen: { at: number | undefined; looks: number } = { at: undefined, looks: 0 };
  return {
    async connect(token) {
      const bot = await new Telegram(token, base).name();
      open = { token, bot, code: randomBytes(16).toString("base64url"), until: now() + CONNECT_MS };
      return { bot, code: open.code };
    },
    async check() {
      const mine = open;
      if (!mine || mine.until < now()) throw new Error("that took too long; start again with the token");
      const telegram = new Telegram(mine.token, base);
      const chat = await telegram.find(mine.code);
      if (chat === undefined || open !== mine) return false;
      await telegram.say(chat, "Alerts are on. Scrip writes here when it needs you, without names or amounts.");
      if (open !== mine) return false;
      open = undefined;
      vault.update((s) => setAlerts(s, { token: mine.token, chat, bot: mine.bot }, now()));
      return true;
    },
    async test() {
      const { alerts } = vault.load();
      if (!alerts) throw new Error("alerts are off");
      await new Telegram(alerts.token, base).say(alerts.chat, "This is a test. Your alerts work.");
      vault.update((s) => void delete s.alerts?.problem);
    },
    off() {
      open = undefined;
      vault.update((s) => setAlerts(s, undefined, now()));
    },
    async look() {
      const s = vault.load(), stopped = stoppedAlert(s, now());
      seen = stopped && seen.at === s.report!.at ? { at: seen.at, looks: seen.looks + 1 } : { at: s.report?.at, looks: stopped ? 1 : 0 };
      if (stopped && seen.looks >= LOOKS) await tell(vault, [stopped], now(), base);
    },
  };
}
