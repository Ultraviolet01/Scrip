// Scrip inside Cloudflare's own runtime on this computer, paying through a made-up AnomaPay and BNB Chain.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { extractUserPublicKeys } from "@anomaorg/anoma-app-sdk";
import { deriveKeys, Vault, type State } from "@scrip/agent";
import { BNB, Indexer, Wallet } from "@scrip/anoma";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, erc20Abi, keccak256, parseAbi, parseTransaction } from "viem";
import { Fake, newWallet } from "../../anoma/test/fake.ts";
import { cloudDrawer } from "../src/drawer.ts";

const PORT = 4791, URL_ = `http://127.0.0.1:${PORT}`, PASSWORD = "correct horse battery", SECRET = "77".repeat(32);
/** Cloudflare's free plan allows 50 calls in one round. The rest is for a slow chain, which is asked more often. */
const MAX_CALLS = 40;
const $ = (n: number) => BigInt(n) * 10n ** 18n;
const keys = deriveKeys(SECRET), me = keys.account.address, ALLOWANCE = "0x00000000000000000000000000000000000a110c";
const dir = mkdtempSync(join(tmpdir(), "scrip-cloud-"));
const abi = [...erc20Abi, ...parseAbi([
  "function isNullifierContained(bytes32) view returns (bool)", "function nonceBitmap(address, uint256) view returns (uint256)",
  "function draw(address, uint256)", "function available(address) view returns (uint256)", "function agent() view returns (address)",
  "function owner() view returns (address)", "function paused() view returns (bool)", "function limits(address) view returns (uint192, uint32, uint32)",
  "event ActionExecuted(bytes32 actionTreeRoot, bytes32[] nullifiers, bytes32[] consumedLogicRefs, bytes32[] commitments, bytes32[] createdLogicRefs)",
])] as const;
const HEAD = 1_000_000n, hex = (n: bigint) => `0x${n.toString(16)}`;

let fake: Fake, ana: Wallet, ben: Wallet, worker: ChildProcess | undefined, said = "", cookie = "", calls = 0;
/** Called once AnomaPay has the next transaction. Its answer never reaches the worker. */
let cut: (() => void) | undefined;

/** Public money, by address and token. */
const purse = new Map<string, bigint>(), permitted = new Set<string>(), used = new Set<bigint>(), mined = new Set<string>();
const at = (who: string, token: string) => `${who} ${token}`.toLowerCase();
const move = (token: string, from: string, to: string, n: bigint) => {
  const have = purse.get(at(from, token)) ?? 0n;
  if (have < n) throw new Error("not enough");
  purse.set(at(from, token), have - n).set(at(to, token), (purse.get(at(to, token)) ?? 0n) + n);
};
const logOf = (t: Fake["landed"][number]) => ({
  address: BNB.adapter, topics: encodeEventTopics({ abi, eventName: "ActionExecuted" }), blockNumber: hex(HEAD - 1n), transactionHash: t.hash, transactionIndex: "0x0", blockHash: t.hash, logIndex: "0x0", removed: false,
  data: encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32[]" }, { type: "bytes32[]" }, { type: "bytes32[]" }, { type: "bytes32[]" }], [t.hash, t.notes, [], t.outputs, []]),
});
/** A made-up BNB Chain with an allowance contract. It reads what the worker signs. */
function chain({ method, params }: { method: string; params: any[] }): unknown {
  switch (method) {
    case "eth_chainId": return "0x38";
    case "eth_blockNumber": return hex(HEAD);
    case "eth_getBlockByNumber": return { number: hex(HEAD), timestamp: hex(BigInt(Math.floor(Date.now() / 1000))), baseFeePerGas: "0x0", transactions: [] };
    case "eth_getBalance": return hex($(1));
    case "eth_maxPriorityFeePerGas": case "eth_gasPrice": return hex(10n ** 8n);
    case "eth_estimateGas": return hex(100_000n);
    case "eth_getTransactionCount": return hex(BigInt(mined.size));
    case "eth_getLogs": return BigInt(params[0].toBlock) >= HEAD - 1n ? fake.landed.map(logOf) : [];
    case "eth_getTransactionReceipt": {
      const t = fake.landed.find((x) => x.hash === params[0]);
      return t || mined.has(params[0]) ? { blockNumber: hex(HEAD - 1n), status: "0x1", transactionHash: params[0], logs: t ? [logOf(t)] : [] } : null;
    }
    case "eth_sendRawTransaction": {
      const { to, data } = parseTransaction(params[0]), { functionName, args } = decodeFunctionData({ abi, data: data! });
      if (functionName === "draw") move(args[0], ALLOWANCE, me, args[1]);
      else if (functionName === "approve") permitted.add(to!.toLowerCase());
      else throw new Error(`the agent should not send ${functionName}`);
      mined.add(keccak256(params[0]));
      return keccak256(params[0]);
    }
    case "eth_call": {
      const { to, data } = params[0], { functionName, args } = decodeFunctionData({ abi, data });
      const say = (result: any) => encodeFunctionResult({ abi, functionName, result } as any);
      switch (functionName) {
        case "isNullifierContained": return say(fake.landed.some((t) => t.notes.includes(args[0])));
        case "nonceBitmap": return say([...used].filter((n) => n >> 8n === args[1]).reduce((w, n) => w | (1n << (n & 255n)), 0n));
        case "balanceOf": return say(purse.get(at(args[0], to)) ?? 0n);
        case "allowance": return say(permitted.has(to.toLowerCase()) ? 2n ** 256n - 1n : 0n);
        case "available": return say(purse.get(at(ALLOWANCE, args[0])) ?? 0n);
        case "agent": return say(me);
        case "owner": return say("0x1111111111111111111111111111111111111111");
        case "paused": return say(false);
        case "limits": return say([$(1000), 604_800, 0]);
        case "approve": return say(true);
        case "draw": return "0x";
      }
    }
  }
  return undefined;
}
const CLAUDE = {
  id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
  content: [{ type: "text", text: JSON.stringify({ from: "Mei Tanaka", label: "Support", amount: "225", currency: "USDC", due: null, number: null, repeat: null }) }],
};
/** Everything outside the worker, in one place so that calls can be counted. */
const outside = createServer((req, res) => {
  calls++;
  let body = "";
  req.on("data", (d) => (body += d)).on("end", async () => {
    const answer = (text: string, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(text);
    try {
      if (req.url!.startsWith("/v1/messages")) return answer(JSON.stringify(CLAUDE));
      if (req.url !== "/bnb") {
        const r = await fetch(fake.url + req.url, { method: req.method!, ...(body ? { body, headers: { "content-type": "application/json" } } : {}) });
        if (cut && req.url === "/api/v1/transactions/bsc") return cut();
        return answer(await r.text(), r.status);
      }
      const asked = JSON.parse(body), one = (q: any) => {
        const result = chain(q);
        return { jsonrpc: "2.0", id: q.id, ...(result === undefined ? { error: { code: -32601, message: `the method ${q.method} does not exist` } } : { result }) };
      };
      answer(JSON.stringify(Array.isArray(asked) ? asked.map(one) : one(asked)));
    } catch (e) {
      answer(String(e), 500);
    }
  });
});

async function start(settings: Record<string, string> = {}): Promise<void> {
  const out = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`;
  const all = { SCRIP_SECRET: SECRET, SCRIP_PASSWORD: PASSWORD, SCRIP_AGENT: "live", BSC_RPC_URL: `${out}/bnb`, ANOMA_BACKEND_URL: out, ANOMA_INDEXER_URL: out, SCRIP_ALLOWANCE: ALLOWANCE, ...settings };
  const file = join(dir, "settings.env");
  writeFileSync(file, Object.entries(all).map(([k, v]) => `${k}=${v}`).join("\n"));
  said = "";
  worker = spawn(join(import.meta.dirname, "../../node_modules/.bin/wrangler"), ["dev", "--local", "--port", String(PORT), "--persist-to", dir, "--env-file", file, "--show-interactive-dev-session=false"], {
    cwd: join(import.meta.dirname, ".."), detached: true, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false", NO_PROXY: "127.0.0.1,localhost" },
  });
  for (const s of [worker.stdout!, worker.stderr!]) s.on("data", (d) => (said += d));
  for (let i = 0; i < 300; i++) {
    if ((await fetch(`${URL_}/demo`).catch(() => undefined))?.ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`the worker did not start:\n${said}`);
}
/** As sudden as a power cut. */
async function kill(): Promise<void> {
  const running = worker;
  worker = undefined;
  if (!running || running.exitCode !== null || running.signalCode) return;
  const gone = new Promise((r) => running.once("close", r));
  process.kill(-running.pid!, "SIGKILL");
  await gone;
}
/** What the object has on disk, read while nothing runs. */
function stored(change: (s: State) => void = () => {}): State {
  const folder = join(dir, "v3/do/scrip-Scrip"), db = new DatabaseSync(join(folder, readdirSync(folder).find((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))!));
  const vault = new Vault(cloudDrawer({ sql: { exec: (query, ...values) => db.prepare(query).all(...(values as any[])) }, transactionSync: (work) => work() }), keys.state);
  vault.update(change);
  const s = vault.load();
  db.close();
  return s;
}
/** A power cut, and back again once the next round is due. */
async function restart(): Promise<State> {
  await kill();
  const s = stored((x) => void (x.report && (x.report.at -= 3_600_000)));
  await start();
  return s;
}
const ask = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(URL_ + path, { redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { Cookie: cookie, ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
const act = async (body: unknown) => {
  const r = await ask("/api/act", body), json = (await r.json()) as any;
  assert.equal(r.status, 200, JSON.stringify(json));
  return json;
};
const view = async () => (await (await ask("/api/view")).json()) as any;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
/** A new payment, and the owner's yes. Over the limit, so it goes out at once on its day. */
const add = async (name: string, to: Wallet, amount: string, token: string, start: string) => {
  const { added } = await act({ do: "add", payee: { name, address: to.payAddress }, label: "Design", amount, token, repeat: "once", start });
  await act({ do: "approve", id: added, terms: (await view()).approvals.find((a: any) => a.scheduleId === added).terms });
};
/** One wake-up by Cloudflare's clock, and how many calls it made. */
const minute = async () => {
  const from = calls;
  assert.equal((await ask("/cdn-cgi/handler/scheduled")).status, 200);
  return calls - from;
};
const has = async (w: Wallet) => (await w.notes(new Indexer({ url: fake.url }))).reduce((s, n) => s + n.quantity, 0n);

before(async () => {
  fake = await Fake.start();
  fake.onDeposit = (p) => {
    if (!permitted.has(p.token.toLowerCase()) || used.has(p.nonce)) return false;
    move(p.token, me, BNB.forwarder, p.amount);
    used.add(p.nonce);
    return true;
  };
  for (const token of Object.values(BNB.tokens)) purse.set(at(ALLOWANCE, token), $(2000));
  [ana, ben] = [await newWallet(), await newWallet()];
  await new Promise<void>((r) => outside.listen(0, "127.0.0.1", r));
});
after(async () => {
  await kill();
  fake.stop();
  outside.close();
  outside.closeAllConnections();
  rmSync(dir, { recursive: true, force: true });
});

test("the whole of Scrip runs on Cloudflare, and a power cut at any moment pays nobody twice", async () => {
  const mine = await Wallet.open(keys.keyring());
  for (let i = 0; i < 12; i++) await fake.fund(extractUserPublicKeys(mine.keyring), "USDC", $(50));
  await start();

  for (const [path, status] of [["/", 200], ["/demo/payments", 200], ["/app", 200], ["/icon.svg", 200], ["/assets/none.js", 404]] as const) {
    const r = await ask(path);
    assert.deepEqual([path, r.status, r.headers.get("x-content-type-options")], [path, status, "nosniff"]);
    assert.match(r.headers.get("content-security-policy")!, /default-src 'self'/);
    await r.text();
  }
  assert.equal((await ask("/api/view")).status, 401);
  assert.equal((await ask("/api/login", { password: "wrong wrong wrong" })).status, 401);
  assert.equal((await ask("/api/login", { password: PASSWORD }, { Origin: "https://elsewhere.example" })).status, 403);
  cookie = (await ask("/api/login", { password: PASSWORD })).headers.get("set-cookie")!.split(";")[0]!;

  await act({ do: "limits", perPayment: "50", perDay: "1000", maxFee: "1", roundTo: "50", leadDays: 3, sendFrom: 0, sendTo: 24 });
  await add("Ana Silva", ana, "320", "USDC", day(0));
  await add("Ben Okafor", ben, "90", "USDT", day(0)); // no private USDT yet
  await add("Ben later", ben, "900", "USDC", day(2)); // more than there is

  const most: number[] = [];
  const gone = new Promise<void>((r) => (cut = r)), round = minute().catch(() => 0);
  // AnomaPay has Ana's payment; the worker does not know.
  await Promise.race([gone, round.then(() => assert.fail(`nothing was sent: ${stored().report?.concerns}\n${said}`))]);
  cut = undefined;
  await kill();
  await round;
  const [sent, ...others] = stored().journal;
  assert.deepEqual([sent!.status, sent!.requestId, others.length], ["sent", undefined, 0], "written down before it was sent");
  assert.equal(await has(ana), $(320));

  for (let i = 0; i < 5; i++) {
    await restart();
    assert.equal((await ask("/api/view")).status, 200, "still signed in");
    most.push(Math.max(...(await Promise.all([minute(), minute()])))); // the clock may even ring twice
  }
  await kill();
  const s = stored();
  assert.deepEqual([await has(ana), await has(ben)], [$(320), $(90)]);
  assert.deepEqual(s.journal.map((t) => t.status), ["settled", "settled"]);
  assert.deepEqual(s.deposits.map((d) => [d.token, d.status]), [["USDC", "landed"], ["USDT", "landed"]]);
  assert.deepEqual(s.report!.concerns, []);
  assert.ok(Math.max(...most) <= MAX_CALLS, `calls in each round: ${most}`);
  console.log(`calls in each round: ${most.join(", ")}`);
  assert.doesNotMatch(said, /Ana|Ben|320|77777777/, "logs hold counts only");
});

test("a missing or mistyped setting is named, and nothing runs", async () => {
  for (const [settings, message] of [[{ SCRIP_SECRET: "" }, /set SCRIP_SECRET first/], [{ SCRIP_AGENT: "Live" }, /SCRIP_AGENT is off, preview/], [{ SCRIP_SECRET: "88".repeat(32) }, /wrong secret/]] as const) {
    await kill();
    await start(settings);
    const r = await ask("/api/view");
    assert.equal(r.status, 503);
    assert.match(await r.text(), message);
    assert.equal(await minute(), 0);
  }
});

test("off does nothing, preview sends nothing, and Claude can read an invoice once that is turned on", async () => {
  const before = fake.submissions + mined.size;
  await kill();
  await start({ SCRIP_AGENT: "", SCRIP_CLAUDE: "on", ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${(outside.address() as AddressInfo).port}` });
  assert.equal(await minute(), 0);
  const read = await ask("/api/read", { text: "Mei Tanaka\nTotal 225.00 USDC" });
  assert.deepEqual([read.status, ((await read.json()) as any).amount], [200, "225"]);
  await add("Ana again", ana, "60", "USDC", day(0));

  await kill();
  const last = stored((x) => void (x.report && (x.report.at -= 3_600_000))).report!.at;
  await start({ SCRIP_AGENT: "preview" });
  assert.ok((await minute()) > 0);
  await kill();
  const { report } = stored();
  assert.deepEqual([report!.live, report!.at > last, report!.decisions.map((d) => d.action)], [false, true, ["pay"]]);
  assert.equal(fake.submissions + mined.size, before);
});
