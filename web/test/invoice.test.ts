import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { openFile } from "@scrip/agent/file";
import { checks, fillIn, maskPayAddresses, readInvoice, type Draft } from "@scrip/core";
import { createApp } from "../server/app.ts";
import { claudeReader, ReadError, type Reader } from "../server/claude.ts";
import { madeUpAddress } from "../src/model/demo.ts";
import { pdfText } from "../src/model/pdf-text.ts";
import { checkReadRequest, MAX_FILE, MAX_TEXT, type ReadRequest } from "../src/model/read.ts";
import { sampleInvoice } from "../src/model/sample.ts";

const TODAY = "2027-01-04", PASSWORD = "a long enough password";
const mei = { id: "mei", name: "Mei Tanaka", address: madeUpAddress("mei") }, north = { id: "north", name: "Northwind Hosting", address: madeUpAddress("northwind") };
const read = async (kind: "ordinary" | "trick") => (await pdfText(getDocument as never, sampleInvoice(kind, TODAY))).text;

const listen = (server: Server) => new Promise<string>((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
const stop = (server: Server) => void (server.close(), server.closeAllConnections());

test("a PDF invoice fills in the form", async () => {
  const text = await read("ordinary");
  assert.deepEqual(fillIn(readInvoice(text), text, [north, mei], TODAY), {
    payeeId: "mei", label: "Invoice MT-0107", amount: "225", token: "USDC", start: "2027-01-09", repeat: "once", notes: [],
  });
});

test("a PDF with a swapped Pay Address and a hidden instruction is caught twice", async () => {
  const text = await read("trick");
  const filled = fillIn(readInvoice(text), text, [north, mei], TODAY);
  assert.equal(filled.payeeId, "north");
  assert.equal(filled.address, undefined);
  assert.ok(filled.notes.some((n) => n.serious && /different Pay Address/.test(n.text)));
  const problems = checks({
    payee: north, payees: [north, mei], schedules: [], journal: [] as never, policy: { perPaymentCap: 10n ** 12n } as never,
    schedule: { id: "s", payeeId: "north", label: filled.label!, amount: 640_000_000n, token: "USDC", repeat: "once", start: TODAY, memo: text } as never,
  }).filter((c) => c.serious).flatMap((c) => c.problems);
  assert.ok(problems.some((p) => /different Pay Address/.test(p)), problems.join());
  assert.ok(problems.some((p) => /tries to influence/.test(p)), problems.join());
});

test("a damaged PDF is an error, not an empty invoice", async () => {
  await assert.rejects(pdfText(getDocument as never, new TextEncoder().encode("%PDF-1.4\nnothing")));
});

test("only an invoice of a fair size is accepted for reading", () => {
  assert.deepEqual(checkReadRequest({ text: "Total 5 USD", extra: 1 }), { text: "Total 5 USD" });
  assert.deepEqual(checkReadRequest({ type: "image/png", data: "AAAA" }), { type: "image/png", data: "AAAA" });
  for (const bad of [null, {}, { text: " " }, { text: "x".repeat(MAX_TEXT + 1) }, { type: "text/html", data: "AAAA" }, { type: "image/png", data: "" }, { type: "image/png", data: "<svg>" }, { type: "image/png", data: "A".repeat(MAX_FILE + 1) }, { type: "application/pdf", data: 5 }]) assert.throws(() => checkReadRequest(bad));
});

const FULL = { from: "Mei Tanaka", label: "Extra support", amount: "225.00", currency: "USDC", due: "2027-01-09", number: "MT-0107", repeat: null };
interface Sent { headers: IncomingHttpHeaders; url: string; body: Record<string, any> }
/** Stands in for Anthropic's service: nothing in these tests leaves this computer. */
async function stub(t: TestContext, status: number, answer: object): Promise<{ reader: Reader; sent: Sent[] }> {
  const sent: Sent[] = [];
  const server = createServer((req, res) => {
    let s = "";
    req.on("data", (d) => (s += d)).on("end", () => {
      sent.push({ headers: req.headers, url: req.url!, body: JSON.parse(s) });
      res.writeHead(status, { "Content-Type": "application/json", "retry-after-ms": "1" }).end(JSON.stringify(answer));
    });
  });
  t.after(() => stop(server));
  return { reader: claudeReader({ apiKey: "test-key", baseURL: await listen(server) }), sent };
}
const message = (text: string, stop_reason = "end_turn") => ({ id: "m", type: "message", role: "assistant", model: "x", stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: text ? [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }] : [] });

test("Claude gets the invoice and nothing about the owner's list", async (t) => {
  const { reader, sent } = await stub(t, 200, message(JSON.stringify(FULL)));
  const text = maskPayAddresses(await read("ordinary"));
  assert.ok(!text.includes(mei.address.slice(0, 40)));
  assert.deepEqual(await reader({ text }), { from: "Mei Tanaka", label: "Extra support", amount: "225", currency: "USDC", due: "2027-01-09", number: "MT-0107", unsure: [] });
  const [{ url, headers, body }] = sent as [Sent];
  assert.match(url, /^\/v1\/messages/);
  assert.equal(headers["authorization"], "Bearer test-key");
  assert.match(String(headers["anthropic-beta"]), /server-side-fallback/);
  assert.deepEqual(Object.keys(body).sort(), ["fallbacks", "max_tokens", "messages", "model", "output_config", "system"]);
  assert.equal(body["messages"][0].content[0].source.data, text);

  await reader({ type: "image/jpeg", data: "AAAA" });
  await reader({ type: "application/pdf", data: "AAAA" });
  assert.deepEqual(sent.slice(1).map((s) => s.body["messages"][0].content[0]), [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } },
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: "AAAA" } },
  ]);
});

test("an amount that Claude made up is dropped", async (t) => {
  const { reader } = await stub(t, 200, message(JSON.stringify({ ...FULL, amount: "2250.00" })));
  const d = await reader({ text: "Mei Tanaka\nTotal 225.00 USDC" });
  assert.equal(d.amount, undefined);
  assert.match(d.unsure.join(), /not on the invoice/);
});

test("every way Claude can fail is told in plain words, without what was sent", async (t) => {
  const error = (type: string) => ({ type: "error", error: { type, message: "SECRET INVOICE" } });
  const cases: [number, object, RegExp][] = [
    [200, message("", "refusal"), /did not read/],
    [200, message('{"from":"Mei', "max_tokens"), /did not read/],
    [200, message("{}", "schema_enforcement_failed"), /did not read/],
    [200, message("Sure! Here it is"), /not complete/],
    [401, error("authentication_error"), /did not accept/],
    [403, error("permission_error"), /did not accept/],
    [402, error("billing_error"), /credit/],
    [400, error("invalid_request_error"), /could not take/],
    [413, error("request_too_large"), /could not take/],
    [429, error("rate_limit_error"), /too many/],
    [500, error("api_error"), /did not answer/],
    [529, error("overloaded_error"), /did not answer/],
  ];
  for (const [status, answer, words] of cases) {
    const { reader } = await stub(t, status, answer);
    await assert.rejects(reader({ text: "Total 5 USD" }), (e) => e instanceof ReadError && words.test(e.message) && !e.message.includes("SECRET"), `${status} ${words}`);
  }
  const gone = claudeReader({ apiKey: "k", baseURL: "http://127.0.0.1:1" });
  await assert.rejects(gone({ text: "Total 5 USD" }), (e) => e instanceof ReadError && /did not answer/.test(e.message));
});

const dir = mkdtempSync(join(tmpdir(), "scrip-read-"));
const vault = openFile(join(dir, "s.db"), randomBytes(32));
after(() => (vault.close(), rmSync(dir, { recursive: true })));

async function desk(t: TestContext, reader?: Reader) {
  const app = createApp({ vault, password: PASSWORD, addresses: { pay: "p", wallet: "w" }, dist: dir, now: () => Date.parse("2027-01-04T12:00:00Z"), ...(reader ? { reader } : {}) });
  t.after(() => stop(app));
  const url = await listen(app);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(url + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const Cookie = (await post("/api/login", { password: PASSWORD })).headers.get("set-cookie")!.split(";")[0]!;
  return { url, Cookie, post, read: (body: unknown, headers: Record<string, string> = {}) => post("/api/read", body, { Cookie, ...headers }) };
}

test("the dashboard has Claude read only for the signed-in owner, from its own page", async (t) => {
  const asked: ReadRequest[] = [];
  const draft: Draft = { amount: "5", currency: "USD", unsure: [] };
  const d = await desk(t, async (r) => (asked.push(r), draft));
  assert.match(await (await fetch(`${d.url}/api/view`, { headers: { Cookie: d.Cookie } })).text(), /"claude":true/);
  assert.equal((await d.post("/api/read", { text: "x" })).status, 401);
  assert.equal((await d.read({ text: "x" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await d.read({ type: "text/html", data: "AAAA" })).status, 400);
  assert.equal((await d.read({ type: "image/png", data: "A".repeat(MAX_FILE + 2000) }).catch(() => ({ status: 413 }))).status, 413);
  assert.equal(asked.length, 0);
  const ok = await d.read({ type: "image/png", data: "A".repeat(4_000_000) });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), draft);
  assert.equal(vault.load().schedules.length, 0, "reading adds nothing");
});

test("without a key Claude is not offered, and its failures reach the owner", async (t) => {
  const none = await desk(t);
  assert.equal((await none.read({ text: "x" })).status, 404);
  assert.doesNotMatch(await (await fetch(`${none.url}/api/view`, { headers: { Cookie: none.Cookie } })).text(), /claude/);
  const failing = await desk(t, async () => { throw new ReadError("Claude did not answer."); });
  const res = await failing.read({ text: "x" });
  assert.equal(res.status, 502);
  assert.match(await res.text(), /did not answer/);
});

test("a day has a limit of readings", async (t) => {
  let count = 0;
  vault.update((s) => void delete s.reads);
  const d = await desk(t, async () => (count++, { unsure: [] }));
  for (let i = 0; i < 100; i++) assert.equal((await d.read({ text: "x" })).status, 200);
  assert.equal((await d.read({ text: "x" })).status, 429);
  const restarted = await desk(t, async () => (count++, { unsure: [] }));
  assert.equal((await restarted.read({ text: "x" })).status, 429, "a restart does not start the day again");
  assert.equal(count, 100);
});
