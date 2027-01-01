// Where the dashboard gets its data: your own agent's server, or the demo in this browser.

import { fromJson } from "@scrip/agent/records";
import type { Draft } from "@scrip/core";
import type { Action } from "./model/act.ts";
import { Demo } from "./model/demo.ts";
import type { ReadRequest } from "./model/read.ts";
import type { View } from "./model/view.ts";

export type AlertRequest = { do: "connect"; token: string } | { do: "check" | "test" | "off" };

export interface Source {
  demo?: Demo;
  /** How often to look again. */
  every: number;
  load(): Promise<View>;
  act(a: Action): Promise<{ view: View; added?: string }>;
  /** Sends an invoice to Claude. Not in the demo. */
  read?(r: ReadRequest): Promise<Draft>;
  /** Connects or stops the Telegram bot. Not in the demo. */
  alerts?(r: AlertRequest): Promise<{ bot?: string; code?: string; on?: boolean }>;
}

export class SignedOut extends Error {}
/** This copy of the site has no agent behind it. */
export class NoServer extends Error {}

export function demoSource(): Source {
  const demo = new Demo(Date.now());
  return {
    demo, every: 3000,
    load: async () => (demo.settle(), demo.view()),
    act: async (a) => {
      const added = demo.act(a);
      return { view: demo.view(), ...(added ? { added } : {}) };
    },
  };
}

async function call(path: string, body?: unknown): Promise<any> {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {
    throw new Error("The server did not answer. Check your connection and that it is running.");
  });
  if (!res.headers.get("content-type")?.startsWith("application/json")) throw new NoServer();
  const answer = fromJson(await res.text());
  if (res.ok) return answer;
  if (res.status === 401 && path !== "/api/login") throw new SignedOut();
  throw new Error(answer.error ?? "That did not work.");
}

export const serverSource: Source = { every: 15_000, load: () => call("/api/view"), act: (a) => call("/api/act", a), read: (r) => call("/api/read", r), alerts: (r) => call("/api/alerts", r) };
export const signIn = (password: string) => call("/api/login", { password });
export const signOut = (everywhere: boolean) => call("/api/logout", { everywhere });
