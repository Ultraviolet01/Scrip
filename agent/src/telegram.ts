// Sends the owner's alerts through a Telegram bot that the owner made.

import { alertText, toTell, told, type Alert } from "./alerts.ts";
import type { Vault } from "./state.ts";

/** A problem the owner can be told about. It never holds the bot's token, which is part of every address. */
export class TelegramError extends Error {}

export class Telegram {
  readonly #url: string;

  constructor(token: string, base = "https://api.telegram.org") {
    if (!/^\d{5,20}:[A-Za-z0-9_-]{30,80}$/.test(token)) throw new TelegramError("that is not a bot token; it looks like 123456789:AAE... and BotFather gives it to you");
    this.#url = `${base}/bot${token}/`;
  }

  async #call(method: string, params: object = {}): Promise<any> {
    let answer: { ok?: boolean; result?: unknown };
    let status: number;
    try {
      const res = await fetch(this.#url + method, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params), redirect: "error", signal: AbortSignal.timeout(15_000) });
      status = res.status;
      answer = await res.json() as typeof answer;
    } catch {
      throw new TelegramError("Telegram did not answer");
    }
    if (answer?.ok === true) return answer.result;
    throw new TelegramError(
      status === 401 || status === 404 ? "Telegram does not know this bot token; it may have been replaced"
        : status === 403 ? "the bot may not write to you; open it in Telegram and press Start again"
        : status === 409 ? "another program already reads this bot's messages; make a new bot for Scrip"
        : status === 429 ? "Telegram is getting too many messages; Scrip tries again later"
        : `Telegram refused (${status})`,
    );
  }

  /** The bot's username. */
  async name(): Promise<string> {
    const name = (await this.#call("getMe"))?.username;
    if (typeof name !== "string" || !/^\w{3,40}$/.test(name)) throw new TelegramError("Telegram did not say what this bot is called");
    return name;
  }

  /** The private chat of whoever started the bot with this code. Anyone can write to a bot, and only the owner has the code. */
  async find(code: string): Promise<number | undefined> {
    const updates = await this.#call("getUpdates", { offset: -100, limit: 100, timeout: 0, allowed_updates: ["message"] });
    const message = (Array.isArray(updates) ? updates : []).map((u) => u?.message).findLast((m) => m?.chat?.type === "private" && m.text === `/start ${code}`);
    return Number.isSafeInteger(message?.chat.id) ? message.chat.id : undefined;
  }

  async say(chat: number, text: string): Promise<void> {
    await this.#call("sendMessage", { chat_id: chat, text, link_preview_options: { is_disabled: true } });
  }
}

/** Tells the owner, if there is something new and alerts are on. Returns what went wrong, if anything. */
export async function tell(vault: Vault, alerts: readonly Alert[], now: number, base?: string): Promise<string | undefined> {
  const s = vault.load();
  if (!s.alerts || !toTell(s, alerts, now)) return undefined;
  const { token, chat } = s.alerts;
  // The owner may turn alerts off or change the bot while a message is on its way.
  const same = (f: (x: typeof s) => void) => vault.update((x) => void (x.alerts?.token === token && x.alerts.chat === chat && f(x)));
  try {
    await new Telegram(token, base).say(chat, alertText(alerts));
    same((x) => told(x, alerts, now));
    return undefined;
  } catch (e) {
    if (!(e instanceof TelegramError)) throw e;
    if (s.alerts.problem !== e.message) same((x) => void (x.alerts!.problem = e.message));
    return e.message;
  }
}
