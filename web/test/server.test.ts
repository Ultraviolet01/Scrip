import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { randomBytes } from "node:crypto";
import { openFile } from "@scrip/agent/file";
import { createApp } from "../server/app.ts";
import { madeUpAddress } from "../src/model/demo.ts";

const PASSWORD = "a long enough password";
const dir = mkdtempSync(join(tmpdir(), "scrip-web-"));
const vault = openFile(join(dir, "s.db"), randomBytes(32));
let now = Date.parse("2027-01-04T12:00:00Z");
mkdirSync(join(dir, "dist/assets"), { recursive: true });
writeFileSync(join(dir, "dist/index.html"), "<p>page</p>");
writeFileSync(join(dir, "dist/assets/a.js"), "1");
writeFileSync(join(dir, "secret.txt"), "secret");
const app = createApp({ vault, password: PASSWORD, addresses: { pay: "p", wallet: "w" }, dist: join(dir, "dist"), now: () => now, guessMs: 1 });
let port = 0;

before(() => new Promise<void>((r) => app.listen(0, "127.0.0.1", () => ((port = (app.address() as AddressInfo).port), r()))));
after(() => {
  app.close();
  app.closeAllConnections();
  vault.close();
  rmSync(dir, { recursive: true });
});

interface Answer { status: number; text: string; headers: Record<string, string | string[] | undefined> }
/** Raw, so a path or a header is sent exactly as written. */
const ask = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<Answer>((resolve, reject) => {
  const req = request({ port, host: "127.0.0.1", method, path, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers } }, (res) => {
    let text = "";
    res.on("data", (d) => (text += d)).on("end", () => resolve({ status: res.statusCode!, text, headers: res.headers }));
  }).on("error", reject);
  req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
});
const signIn = async () => {
  const res = await ask("POST", "/api/login", { password: PASSWORD });
  assert.equal(res.status, 200);
  return String(res.headers["set-cookie"]).split(";")[0]!;
};
let cookie = "";
beforeEach(async () => void (cookie = await signIn()));

const bill = { do: "add", payee: { name: "Ana", address: madeUpAddress("ana") }, label: "Work", amount: "50", token: "USDC", repeat: "once", start: "2027-02-08" };

test("nothing is shown or changed without signing in", async () => {
  for (const c of ["", "scrip=", `scrip=${"A".repeat(43)}`]) {
    assert.equal((await ask("GET", "/api/view", undefined, { Cookie: c })).status, 401);
    assert.equal((await ask("POST", "/api/act", { do: "pause", paused: true }, { Cookie: c })).status, 401);
  }
  assert.equal(vault.load().policy.paused, false);
  const wrong = await ask("POST", "/api/login", { password: "a long enough passwore" });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers["set-cookie"], undefined);
});

test("the owner sees and changes the agent's own records", async () => {
  const added = await ask("POST", "/api/act", bill, { Cookie: cookie });
  assert.equal(added.status, 200, added.text);
  assert.equal(vault.load().schedules.length, 1);
  assert.match((await ask("GET", "/api/view", undefined, { Cookie: cookie })).text, /Work/);
});

test("a refused change leaves nothing behind", async () => {
  const before = vault.load();
  // The payee part is fine and the amount is not.
  const res = await ask("POST", "/api/act", { ...bill, payee: { name: "Half", address: madeUpAddress("half") }, token: "USDC", end: { after: 0 }, repeat: "weekly" }, { Cookie: cookie });
  assert.equal(res.status, 400);
  assert.deepEqual(vault.load(), before);
});

test("the cookie is out of reach of scripts and other sites, and https is needed off this computer", async () => {
  const login = (headers: Record<string, string>) => ask("POST", "/api/login", { password: PASSWORD }, headers);
  const local = String((await login({})).headers["set-cookie"]);
  assert.match(local, /HttpOnly; SameSite=Strict/);
  assert.equal((await login({ Host: "scrip.example" })).status, 400);
  assert.match(String((await login({ Host: "scrip.example", "X-Forwarded-Proto": "https" })).headers["set-cookie"]), /; Secure$/);
});

test("another site cannot make a change", async () => {
  const pause = { do: "pause", paused: true };
  for (const Origin of ["https://evil.example", "null", "http://127.0.0.1:1"]) assert.equal((await ask("POST", "/api/act", pause, { Cookie: cookie, Origin })).status, 403, Origin);
  assert.equal((await ask("POST", "/api/act", JSON.stringify(pause), { Cookie: cookie, "Content-Type": "text/plain" })).status, 415);
  assert.equal(vault.load().policy.paused, false);
  assert.equal((await ask("POST", "/api/act", { do: "pause", paused: false }, { Cookie: cookie, Origin: `http://127.0.0.1:${port}` })).status, 200);
});

test("signing out everywhere ends every session, and only when asked for", async () => {
  const second = await signIn();
  assert.equal((await ask("POST", "/api/logout", { everywhere: "true" }, { Cookie: second })).status, 200);
  assert.equal((await ask("GET", "/api/view", undefined, { Cookie: cookie })).status, 200);
  const third = await signIn();
  assert.equal((await ask("POST", "/api/logout", { everywhere: true }, { Cookie: third, Origin: "https://evil.example" })).status, 403);
  assert.equal((await ask("POST", "/api/logout", { everywhere: true }, { Cookie: third })).status, 200);
  for (const c of [cookie, third]) assert.equal((await ask("GET", "/api/view", undefined, { Cookie: c })).status, 401);
});

test("signing out and time both end a session", async () => {
  const second = await signIn();
  assert.equal((await ask("POST", "/api/logout", {}, { Cookie: cookie })).status, 200);
  assert.equal((await ask("GET", "/api/view", undefined, { Cookie: cookie })).status, 401);
  assert.equal((await ask("GET", "/api/view", undefined, { Cookie: second })).status, 200);
  now += 12 * 3_600_000;
  assert.equal((await ask("GET", "/api/view", undefined, { Cookie: second })).status, 401);
});

test("a flood of guesses is turned away", async () => {
  const all = await Promise.all(Array.from({ length: 30 }, () => ask("POST", "/api/login", { password: "wrong wrong wrong" })));
  assert.ok(all.some((r) => r.status === 429));
  assert.ok(all.every((r) => r.status === 429 || r.status === 401));
  await signIn(); // and the owner can still get in afterwards
});

test("only the built pages are served", async () => {
  assert.equal((await ask("GET", "/app/approvals")).text, "<p>page</p>");
  assert.equal((await ask("GET", "/assets/a.js")).text, "1");
  for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt", "/..\\secret.txt", "/missing.js"]) {
    const res = await ask("GET", path);
    assert.equal(res.status, 404, path);
    assert.doesNotMatch(res.text, /secret$/);
  }
  assert.match(String((await ask("GET", "/")).headers["content-security-policy"]), /default-src 'self'/);
});

test("broken and oversized requests are refused without details", async () => {
  assert.equal((await ask("POST", "/api/act", "{", { Cookie: cookie })).status, 400);
  assert.equal((await ask("POST", "/api/act", { memo: "x".repeat(200_000) }, { Cookie: cookie })).status, 413);
  assert.equal((await ask("GET", "/api/nothing", undefined, { Cookie: cookie })).status, 404);
});

test("a short password is not accepted", () => {
  assert.throws(() => createApp({ vault, password: "short", addresses: { pay: "", wallet: "" }, dist: dir }), /at least 16/);
});

test("a restart keeps you signed in, and a new password signs everyone out", async (t) => {
  const again = async (password: string) => {
    const other = createApp({ vault, password, addresses: { pay: "p", wallet: "w" }, now: () => now, guessMs: 1 });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    t.after(() => (other.close(), other.closeAllConnections()));
    return (await fetch(`http://127.0.0.1:${(other.address() as AddressInfo).port}/api/view`, { headers: { Cookie: cookie } })).status;
  };
  assert.equal(await again(PASSWORD), 200);
  assert.equal(await again("another long password"), 401);
});
