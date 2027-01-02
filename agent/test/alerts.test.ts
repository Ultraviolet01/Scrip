import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { addDays } from "@scrip/core";
import { alertText, emptyState, openAlerts, stoppedAlert, Telegram, TelegramError, tell, toTell, type Alert, type State } from "../src/index.ts";
import { openFile } from "../src/file.ts";
import * as owner from "../src/owner.ts";
import { $, ana, at, DAY, dir, fake, HOUR, setup } from "./setup.ts";

const TODAY = "2027-01-08", TOKEN = `123456789:${"A".repeat(35)}`;

/** Stands in for Telegram: nothing in these tests leaves this computer. */
const bot = { status: 200, sent: [] as { chat_id: number; text: string }[], asked: [] as string[], updates: [] as object[], result: undefined as unknown };
const server = createServer((req, res) => {
  let s = "";
  req.on("data", (d) => (s += d)).on("end", () => {
    const method = req.url!.split("/").at(-1)!;
    bot.asked.push(req.url!);
    const ok = bot.status === 200;
    if (ok && method === "sendMessage") bot.sent.push(JSON.parse(s));
    const result = { getMe: { id: 1, is_bot: true, username: "kora_scrip_bot" }, getUpdates: bot.updates, sendMessage: { message_id: 1 } }[method];
    res.writeHead(bot.status, { "Content-Type": "application/json" }).end(JSON.stringify(ok ? { ok, result: bot.result ?? result } : { ok, error_code: bot.status, description: `SECRET ${TOKEN}` }));
  });
});
let url = "";
before(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", () => ((url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r()))));
after(() => (server.close(), server.closeAllConnections()));
beforeEach(() => Object.assign(bot, { status: 200, sent: [], asked: [], updates: [], result: undefined }));

/** A company with limits, one payee and a fresh report. */
function state(more: (s: State) => void = () => {}): State {
  const s = emptyState();
  owner.setLimits(s, { perPaymentCap: $(500), dailyCap: $(1000) });
  owner.savePayee(s, { id: "ana", name: "Ana Silva", address: ana.payAddress });
  s.report = { at: at(TODAY, 12), live: true, decisions: [], concerns: [], short: [], upcoming: [] };
  s.alerts = { token: TOKEN, chat: 7, bot: "b", sent: {} };
  more(s);
  return s;
}
const bill = (s: State, id: string, start: string, { amount = 50, approve = true, ...more }: { amount?: number; approve?: boolean; [k: string]: unknown } = {}) => {
  owner.addSchedule(s, { id, payeeId: "ana", label: "Design for Ana", amount: $(amount), token: "USDC", repeat: "once", start, ...more } as never);
  if (approve) s.schedules.at(-1)!.approvedTerms = owner.review(s, id).terms;
};
const keys = (s: State, hour = 12) => openAlerts(s, at(TODAY, hour)).map((a) => a.key).sort();

test("an approval is asked from the day before, and only while it is missing", () => {
  const s = state((s) => {
    bill(s, "fine", TODAY);
    bill(s, "tomorrow", addDays(TODAY, 1), { approve: false });
    bill(s, "today", TODAY, { approve: false });
    bill(s, "far", addDays(TODAY, 2), { approve: false });
    bill(s, "big", addDays(TODAY, 1), { amount: 600 });
  });
  assert.deepEqual(keys(s), ["approval:big", "approval:today", "approval:tomorrow"]);
  owner.approve(s, "tomorrow", owner.review(s, "tomorrow").terms);
  owner.answer(s, "big", "big", "approve", owner.review(s, "big").terms, at(TODAY));
  owner.answer(s, "today", "today", "reject", owner.review(s, "today").terms, at(TODAY));
  assert.deepEqual(keys(s), []);
  owner.setAmount(s, "big", $(700));
  assert.deepEqual(keys(s), ["approval:big"], "a changed amount asks again");
});

test("nobody is told about what they stopped themselves, or about a preview", () => {
  const all = (s: State) => bill(s, "x", TODAY, { approve: false });
  assert.deepEqual(keys(state(all)), ["approval:x"]);
  for (const stop of [
    (s: State) => owner.pause(s, undefined, true), (s: State) => owner.pause(s, "x", true), (s: State) => owner.cancel(s, "x"), (s: State) => owner.blockPayee(s, "ana", true),
    (s: State) => owner.skip(s, "x", "x", at(TODAY)), (s: State) => void (s.report!.live = false), (s: State) => void delete s.report,
  ]) assert.deepEqual(keys(state((s) => (all(s), stop(s)))), [], String(stop));
});

test("a payment that keeps failing, and one that is late, each have their own line", () => {
  const attempt = (ref: string, status: "failed" | "sent", i = 0) => ({ id: `${ref}${i}`, items: [{ ref, scheduleId: ref, payeeId: "ana", address: ana.payAddress, amount: $(50), token: "USDC" as const, due: TODAY, ownerApproved: false }], notes: [`${ref}${i}`], outputs: [], status, createdAt: at(TODAY, 9), attempts: 1 });
  const s = state((s) => {
    bill(s, "flaky", TODAY);
    bill(s, "stuck", addDays(TODAY, -1));
    bill(s, "waiting", addDays(TODAY, -1));
    s.journal = [attempt("flaky", "failed", 0), attempt("flaky", "failed", 1), attempt("stuck", "sent")];
  });
  assert.deepEqual(keys(s), ["late:stuck", "late:waiting"], "two failures are still being retried");
  s.journal = [...s.journal, attempt("flaky", "failed", 2)];
  assert.deepEqual(keys(s), ["failing:flaky", "late:stuck", "late:waiting"]);
  assert.equal(alertText(openAlerts(s, at(TODAY, 12))), "Scrip needs you\n\n• 1 payment keeps failing\n• 2 payments are late\n\nOpen your dashboard for the details.");
});

test("money is told twice: when it will run out, and again when that is close", () => {
  const s = state((s) => void (s.report!.short = [{ token: "USDC", on: "2027-01-20", missing: $(10) }]));
  assert.deepEqual(keys(s), ["money"]);
  assert.match(alertText(openAlerts(s, at(TODAY))), /next 2 weeks/);
  s.report!.short.push({ token: "USDT", on: "2027-01-11", missing: $(10) });
  assert.deepEqual(keys(s), ["money:soon"]);
  assert.match(alertText(openAlerts(s, at(TODAY))), /next 3 days/);
});

test("no message says who, how much, for what or when", () => {
  const s = state((s) => {
    bill(s, "design-ana", addDays(TODAY, 1), { amount: 612, approve: false });
    bill(s, "ana-late", addDays(TODAY, -2), { amount: 77 });
    Object.assign(s.report!, { short: [{ token: "USDC", on: "2027-01-20", missing: $(341) }], concerns: ["the allowance does not cover the USDC payments due by 2027-01-11", "the agent's wallet is low on BNB for network fees"], blindSince: at(TODAY, 2) });
  });
  const text = alertText([...openAlerts(s, at(TODAY)), stoppedAlert(s, at(TODAY, 20))!]);
  assert.equal(text.match(/•/g)!.length, 7, text);
  assert.doesNotMatch(text, /ana|silva|design|612|77|341|USDC|2027|jan|\$/i);
  assert.equal(alertText([]), "");
});

test("a problem is told once, then once a day, and never at night", () => {
  const s = state((s) => bill(s, "x", TODAY, { approve: false }));
  const alerts = openAlerts(s, at(TODAY, 12));
  assert.equal(toTell(s, alerts, at(TODAY, 3)), false, "before the sending hours");
  assert.equal(toTell(s, alerts, at(TODAY, 18)), false, "after them");
  assert.equal(toTell(s, alerts, at(TODAY, 8)), true);
  s.alerts!.sent = { "approval:x": at(TODAY, 9) };
  assert.equal(toTell(s, alerts, at(TODAY, 17)), false);
  assert.equal(toTell(s, alerts, at(addDays(TODAY, 1), 9)), true);
  assert.equal(toTell(s, [...alerts, { key: "gas", kind: "gas" }], at(TODAY, 10)), true, "something new does not wait");
  const once: Alert[] = [{ key: "stopped:1", kind: "stopped", once: true }];
  s.alerts!.sent = { "stopped:1": at(TODAY, 9) };
  assert.equal(toTell(s, once, at(addDays(TODAY, 1), 9)), false);
  assert.equal(toTell(s, [], at(TODAY, 12)), false);
  delete s.alerts;
  assert.equal(toTell(s, alerts, at(TODAY, 12)), false, "alerts are off");
});

test("the dashboard notices that the agent stopped", () => {
  const s = state();
  assert.equal(stoppedAlert(s, s.report!.at + 20 * 60_000), undefined);
  assert.equal(stoppedAlert(s, s.report!.at + 31 * 60_000)!.key, `stopped:${s.report!.at}`);
  s.policy.paused = true;
  assert.equal(stoppedAlert(s, s.report!.at + DAY), undefined);
});

let n = 0;
const vaultWith = (s: State) => {
  const v = openFile(join(dir, `alerts${++n}.db`), randomBytes(32));
  v.update((x) => void Object.assign(x, s));
  return v;
};

test("one message tells everything that is open, and it is not sent twice", async () => {
  const v = vaultWith(state((s) => (bill(s, "x", TODAY, { approve: false }), bill(s, "y", TODAY, { approve: false }))));
  const now = at(TODAY, 12), go = (t: number) => tell(v, openAlerts(v.load(), t), t, url);
  assert.equal(await go(now), undefined);
  assert.deepEqual(bot.sent.map((m) => [m.chat_id, m.text.split("\n")[2]]), [[7, "• 2 payments wait for your approval"]]);
  await go(now + HOUR);
  assert.equal(bot.sent.length, 1);
  v.update((s) => bill(s, "z", TODAY, { approve: false }));
  await go(now + 2 * HOUR);
  assert.match(bot.sent[1]!.text, /3 payments/);
  await go(now + 23 * HOUR);
  assert.equal(bot.sent.length, 2, "the older two were told again with the new one");
  v.close();
});

test("a message that did not arrive is tried again, and the owner sees why on the dashboard", async () => {
  const v = vaultWith(state((s) => bill(s, "x", TODAY, { approve: false })));
  const now = at(TODAY, 12), go = () => tell(v, openAlerts(v.load(), now), now, url);
  bot.status = 403;
  assert.match((await go())!, /press Start again/);
  assert.match(v.load().alerts!.problem!, /press Start again/);
  bot.status = 200;
  await go();
  assert.equal(bot.sent.length, 1);
  assert.equal(v.load().alerts!.problem, undefined);
  v.close();
});

test("turning alerts off while a message is on its way keeps them off", async () => {
  const v = vaultWith(state((s) => bill(s, "x", TODAY, { approve: false })));
  const going = tell(v, openAlerts(v.load(), at(TODAY, 12)), at(TODAY, 12), url);
  v.update((s) => owner.setAlerts(s, undefined));
  await going;
  assert.equal(v.load().alerts, undefined);
  v.close();
});

test("only the person with the code is found", async () => {
  const t = new Telegram(TOKEN, url);
  assert.equal(await t.name(), "kora_scrip_bot");
  const message = (id: unknown, text: string, type = "private") => ({ update_id: 1, message: { chat: { id, type }, text } });
  bot.updates = [message(1, "/start"), message(2, "/start wrong"), message(-3, "/start code", "group"), { update_id: 2, edited_message: {} }, message(4, "please /start code"), message("5", "/start code")];
  assert.equal(await t.find("code"), undefined);
  bot.updates.push(message(6, "/start code"), message(7, "hello"));
  assert.equal(await t.find("code"), 6);
});

test("the bot's token never shows in an error, and only a token can be in an address", async () => {
  for (const bad of ["", "abc", `${TOKEN}/../x`, `${TOKEN} `, "1:2", `${TOKEN}?a=b`]) assert.throws(() => new Telegram(bad, url), TelegramError, bad);
  for (const status of [400, 401, 403, 404, 409, 429, 500]) {
    bot.status = status;
    await assert.rejects(new Telegram(TOKEN, url).say(1, "x"), (e) => e instanceof TelegramError && !e.message.includes("AAAA") && !e.message.includes("SECRET") && !e.cause, String(status));
  }
  await assert.rejects(new Telegram(TOKEN, "http://127.0.0.1:1").say(1, "x"), (e) => e instanceof TelegramError && /did not answer/.test(e.message) && !e.cause);
  bot.status = 200;
  bot.result = { username: "<b>x</b>" };
  await assert.rejects(new Telegram(TOKEN, url).name(), TelegramError);
});

test("a real round leads to an alert: no approval, no connection, too small an allowance", async () => {
  const s = await setup();
  s.vault.update((st) => owner.setAlerts(st, { token: TOKEN, chat: 9, bot: "b" }));
  s.clock.now = at("2027-01-08", 12);
  const round = async () => {
    await s.agent.round({ live: true });
    return openAlerts(s.vault.load(), s.clock.now).map((a) => a.key);
  };
  s.add("pay", "ana", 100, "weekly", "2027-01-15");
  assert.deepEqual(await round(), []);
  fake.indexerStatus = 500;
  assert.deepEqual(await round(), [], "a moment without connection is nothing");
  s.clock.now += HOUR;
  assert.deepEqual(await round(), ["blind"]);
  fake.indexerStatus = 200;
  assert.deepEqual(await round(), []);
  s.treasury.cap = $(50);
  s.clock.now = at("2027-01-13", 12);
  assert.deepEqual(await round(), ["allowance"]);
  s.treasury.bnb = 0n;
  s.treasury.cap = $(1000);
  s.vault.update((st) => owner.setAmount(st, "pay", $(200)));
  s.vault.update((st) => owner.approve(st, "pay", owner.review(st, "pay").terms));
  s.clock.now += HOUR;
  assert.ok((await round()).includes("gas"));
});
