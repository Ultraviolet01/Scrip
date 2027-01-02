import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { openFile } from "@scrip/agent/file";
import { emptyState, type State } from "@scrip/agent/records";
import { alertDesk } from "../server/alerts.ts";
import { createApp } from "../server/app.ts";
import { Demo } from "../src/model/demo.ts";

const PASSWORD = "a long enough password", TOKEN = `123456789:${"B".repeat(35)}`, MINUTE = 60_000;
const listen = (s: Server) => new Promise<string>((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

/** Stands in for Telegram. */
const bot = { ok: true, messages: [] as object[], sent: [] as string[] };
const telegram = createServer((req, res) => {
  let s = "";
  req.on("data", (d) => (s += d)).on("end", () => {
    const method = req.url!.split("/").at(-1);
    if (bot.ok && method === "sendMessage") bot.sent.push(JSON.parse(s).text);
    res.writeHead(bot.ok ? 200 : 401, { "Content-Type": "application/json" }).end(JSON.stringify(bot.ok ? { ok: true, result: method === "getMe" ? { username: "kora_bot" } : method === "getUpdates" ? bot.messages : {} } : { ok: false }));
  });
});

const dir = mkdtempSync(join(tmpdir(), "scrip-alerts-"));
const vault = openFile(join(dir, "s.db"), randomBytes(32));
let now = 0, app: Server, desk: ReturnType<typeof alertDesk>, url = "", Cookie = "";
const post = (body: unknown, headers: Record<string, string> = { Cookie }) => fetch(`${url}/api/alerts`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const press = (code: string) => void bot.messages.push({ message: { chat: { id: 5, type: "private" }, text: `/start ${code}` } });
const view = async () => (await fetch(`${url}/api/view`, { headers: { Cookie } })).text();

before(async () => {
  const base = await listen(telegram);
  desk = alertDesk(vault, () => now, base);
  app = createApp({ vault, password: PASSWORD, addresses: { pay: "p", wallet: "w" }, dist: dir, alerts: desk, now: () => now });
  url = await listen(app);
});
after(() => {
  for (const s of [app, telegram]) (s.close(), s.closeAllConnections());
  vault.close();
  rmSync(dir, { recursive: true });
});
beforeEach(async () => {
  Object.assign(bot, { ok: true, messages: [], sent: [] });
  now = Date.parse("2027-01-08T12:00:00Z");
  vault.update((s) => { for (const k of Object.keys(s)) delete (s as any)[k]; Object.assign(s, emptyState()); });
  Cookie = (await fetch(`${url}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) })).headers.get("set-cookie")!.split(";")[0]!;
});

test("connecting a bot: the token, then Start, then a first message", async () => {
  const { bot: name, code } = await (await post({ do: "connect", token: TOKEN })).json() as { bot: string; code: string };
  assert.equal(name, "kora_bot");
  assert.deepEqual(await (await post({ do: "check" })).json(), { on: false });
  assert.equal(vault.load().alerts, undefined, "nothing is kept before the owner pressed Start");
  press(`${code.slice(1)}x`);
  assert.deepEqual(await (await post({ do: "check" })).json(), { on: false }, "a stranger guessed");
  press(code);
  assert.deepEqual(await (await post({ do: "check" })).json(), { on: true });
  assert.match(bot.sent[0]!, /Alerts are on/);
  assert.deepEqual(vault.load().alerts, { token: TOKEN, chat: 5, bot: "kora_bot", sent: {} });
  const seen = await view();
  assert.match(seen, /kora_bot/);
  assert.ok(!seen.includes("BBBB"), "the token never goes back to a browser");

  assert.equal((await post({ do: "test" })).status, 200);
  assert.match(bot.sent[1]!, /test/);
  assert.equal((await post({ do: "off" })).status, 200);
  assert.equal(vault.load().alerts, undefined);
  assert.deepEqual(vault.load().log!.map((l) => l.text), ["Turned on alerts through @kora_bot", "Turned off alerts"]);
  assert.equal((await post({ do: "test" })).status, 400);
});

test("only the signed-in owner can change alerts, from the dashboard's own page", async () => {
  for (const request of [{ do: "connect", token: TOKEN }, { do: "check" }, { do: "test" }, { do: "off" }]) {
    assert.equal((await post(request, {})).status, 401);
    assert.equal((await post(request, { Cookie, Origin: "https://evil.example" })).status, 403);
  }
  for (const bad of [null, {}, { do: "x" }]) assert.equal((await post(bad)).status, 400);
});

test("a wrong token and a late Start are refused in plain words", async () => {
  assert.match(await (await post({ do: "connect", token: "hello" })).text(), /not a bot token/);
  assert.match(await (await post({ do: "connect" })).text(), /not a bot token/);
  bot.ok = false;
  const res = await post({ do: "connect", token: TOKEN });
  assert.equal(res.status, 502);
  assert.match(await res.text(), /does not know this bot token/);
  bot.ok = true;
  const { code } = await (await post({ do: "connect", token: TOKEN })).json() as { code: string };
  press(code);
  now += 16 * MINUTE;
  assert.match(await (await post({ do: "check" })).text(), /took too long/);
  assert.equal(vault.load().alerts, undefined);
});

test("a stopped agent is told once, and not because the computer slept", async () => {
  const report = (at: number) => vault.update((s) => void (s.report = { at, live: true, decisions: [], concerns: [], short: [], upcoming: [] } satisfies State["report"]));
  vault.update((s) => void (s.alerts = { token: TOKEN, chat: 5, bot: "b", sent: {} }));
  const look = async (times: number) => { for (let i = 0; i < times; i++) { await desk.look(); now += 5 * MINUTE; } };
  report(now);
  await look(6);
  assert.deepEqual(bot.sent, [], "still fine");
  // Asleep for three hours. Both programs wake up, and the agent needs a moment.
  now += 180 * MINUTE;
  await look(2);
  report(now);
  await look(2);
  assert.deepEqual(bot.sent, []);
  now += 31 * MINUTE;
  await look(3);
  assert.equal(bot.sent.length, 1);
  assert.match(bot.sent[0]!, /stopped running/);
  await look(5);
  now += 24 * 60 * MINUTE;
  await look(5);
  assert.equal(bot.sent.length, 1);
});

test("the demo shows the same message the phone would get", () => {
  const demo = new Demo(Date.parse("2027-01-04T12:00:00Z"));
  const { text } = demo.view().alerts;
  assert.match(text, /1 payment waits for your approval/);
  assert.match(text, /Money is running low/);
  for (const a of demo.view().approvals) demo.act({ do: "answer", id: a.scheduleId, ref: a.ref ?? a.key, reply: "reject", terms: a.terms });
  assert.doesNotMatch(demo.view().alerts.text, /approval/);
});
