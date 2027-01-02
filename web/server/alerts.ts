// Connects the owner's Telegram bot, and watches whether the agent still runs.

import { randomBytes } from "node:crypto";
import { stoppedAlert, Telegram, tell, type State, type Vault } from "@scrip/agent";
import { setAlerts } from "@scrip/agent/owner";

const CONNECT_MS = 15 * 60_000;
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

/** `looks` in a row before the agent counts as stopped: after a computer wakes up, it needs a moment too. */
export function alertDesk(vault: Vault, now: () => number, base?: string, looks = 3): AlertDesk {
  let seen: { at: number | undefined; looks: number } = { at: undefined, looks: 0 };
  return {
    async connect(token) {
      const bot = await new Telegram(token, base).name();
      const code = randomBytes(16).toString("base64url");
      vault.update((s) => void (s.opening = { token, bot, code, until: now() + CONNECT_MS }));
      return { bot, code };
    },
    async check() {
      const mine = vault.load().opening, still = (s: State) => s.opening?.code === mine?.code;
      if (!mine || mine.until < now()) throw new Error("that took too long; start again with the token");
      const telegram = new Telegram(mine.token, base);
      const chat = await telegram.find(mine.code);
      if (chat === undefined || !still(vault.load())) return false;
      await telegram.say(chat, "Alerts are on. Scrip writes here when it needs you, without names or amounts.");
      return vault.update((s) => {
        if (!still(s)) return false;
        delete s.opening;
        setAlerts(s, { token: mine.token, chat, bot: mine.bot }, now());
        return true;
      });
    },
    async test() {
      const { alerts } = vault.load();
      if (!alerts) throw new Error("alerts are off");
      await new Telegram(alerts.token, base).say(alerts.chat, "This is a test. Your alerts work.");
      vault.update((s) => void delete s.alerts?.problem);
    },
    off() {
      vault.update((s) => {
        delete s.opening;
        setAlerts(s, undefined, now());
      });
    },
    async look() {
      const s = vault.load(), stopped = stoppedAlert(s, now());
      seen = stopped && seen.at === s.report!.at ? { at: seen.at, looks: seen.looks + 1 } : { at: s.report?.at, looks: stopped ? 1 : 0 };
      if (stopped && seen.looks >= looks) await tell(vault, [stopped], now(), base);
    },
  };
}
