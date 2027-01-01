import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { extractUserPublicKeys, createUserKeyring } from "@anomaorg/anoma-app-sdk";
import { isPayAddress as checkedWithoutSdk, payAddress, PAY_KEYS_BYTES, type Item, type Token } from "@scrip/core";
import { bytesToHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { BNB, buildDeposit, Indexer, isPayAddress, NO_ANSWER_MS, NotEnough, pickNotes, ServiceError, TOO_SLOW_MS, type Note, type Wallet } from "../src/index.ts";
import { Fake, newWallet, setup } from "./fake.ts";

const $ = (n: number) => BigInt(Math.round(n * 1000)) * 10n ** 15n;
const item = (ref: string, to: Wallet, amount: number, token: Token = "USDC"): Item => ({ ref, scheduleId: ref, due: "2027-01-01", ownerApproved: false, payeeId: ref, address: to.payAddress, token, amount: $(amount) });

let fake: Fake, ana: Wallet, ben: Wallet;
before(async () => {
  fake = await Fake.start();
  [ana, ben] = [await newWallet(), await newWallet()];
});
after(() => fake.stop());
afterEach(() => {
  Object.assign(fake, { mode: "ok", settings: {}, indexerStatus: 200, indexerBlind: false, held: [], fee: { base: 10n ** 16n, perNote: 10n ** 15n } });
});

test("pays two people in one transfer, with the fee and the change", async () => {
  const s = await setup(fake);
  const before = [await s.held(ana), await s.held(ben), fake.landed.length] as const;
  await s.payer.balance(); // registers the key
  await fake.fund(s.keys, "USDC", $(100));
  await fake.fund(s.keys, "USDT", $(7));
  assert.deepEqual(await s.payer.balance(), { USDC: $(100), USDT: $(7) });

  const sent = await s.payer.pay([item("ana-jan", ana, 30), item("ben-jan", ben, 20.5)]);
  assert.equal(sent.status, "sent");
  assert.ok(sent.requestId);
  assert.deepEqual(await s.payer.settle(), []);
  assert.equal(s.store.journal[0]!.status, "settled");
  assert.equal(s.store.journal[0]!.txHash, fake.landed.at(-1)!.hash);
  assert.equal(fake.landed.length, before[2] + 1);
  assert.equal((await s.held(ana)) - before[0], $(30));
  assert.equal((await s.held(ben)) - before[1], $(20.5));
  // One note in; two payees, fee and change out.
  assert.deepEqual(await s.payer.balance(), { USDC: $(100 - 50.5 - 0.01 - 0.001 * 5), USDT: $(7) });
});

test("counts only notes that are really ours and really worth what they say", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  const other = extractUserPublicKeys(createUserKeyring(crypto.getRandomValues(new Uint8Array(32))));
  await fake.fund(s.keys, "USDC", $(5));
  await fake.fund(s.keys, "USDC", $(1000), undefined, { token: BNB.tokens.USDT }); // USDC note posing as USDT
  await fake.fund(s.keys, "USDC", $(1000), undefined, { token: "0x1111111111111111111111111111111111111111" });
  await fake.fund(s.keys, "USDC", $(1000), undefined, { forwarder: "0x1111111111111111111111111111111111111111" });
  await fake.fund(s.keys, "USDC", $(1000), undefined, { contract: "0xcAbD94195d47f978D366D4Eecf8d464Fd1cEDeE4" }); // AnomaPay's test deployment
  await fake.fund(s.keys, "USDC", $(1000), (r) => ({ ...r, isEphemeral: true }));
  for (const field of ["logicRef", "labelRef", "valueRef", "nkCommitment"] as const) await fake.fund(s.keys, "USDC", $(1000), (r) => ({ ...r, [field]: r.nonce }));
  await fake.fund({ ...other, discoveryPublicKey: s.keys.discoveryPublicKey }, "USDC", $(1000)); // cannot be decrypted
  assert.deepEqual(await s.payer.balance(), { USDC: $(5), USDT: 0n });
});

test("a lost answer is never taken as a failure, and the payment is not repeated", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  await fake.fund(s.keys, "USDC", $(50));
  fake.mode = "drop-after";
  assert.equal((await s.payer.pay([item("x", ana, 10)])).status, "sent");
  fake.mode = "ok";
  await assert.rejects(s.payer.pay([item("x", ana, 10)]), /in flight|already|settled|sent/i);
  await s.payer.settle();
  assert.equal(s.store.journal[0]!.status, "settled");
  await assert.rejects(s.payer.pay([item("x", ana, 10)]));
});

test("a retry spends the first attempt's note, so a late first attempt cannot pay twice", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  await fake.fund(s.keys, "USDC", $(10.014)); // an exact fit that selection would prefer on a retry
  fake.mode = "hold";
  await s.payer.pay([item("x", ana, 30)]);
  await s.payer.settle();
  assert.equal(s.store.journal[0]!.status, "sent");
  s.clock.now += TOO_SLOW_MS + 1;
  await s.payer.settle();
  assert.equal(s.store.journal[0]!.status, "failed");

  const before = await s.held(ana);
  fake.mode = "ok";
  await s.payer.pay([{ ...item("x", ana, 10) }]);
  assert.equal(fake.held.length, 1);
  assert.equal(fake.land(fake.held[0]!), false, "the chain must refuse the first attempt");
  await s.payer.settle();
  assert.deepEqual(s.store.journal.map((t) => t.status), ["failed", "settled"]);
  assert.equal((await s.held(ana)) - before, $(10));
});

test("a failed attempt that lands after all is found, and is not paid again", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  await fake.fund(s.keys, "USDC", $(50));
  fake.mode = "fail";
  await s.payer.pay([item("x", ana, 10)]);
  await s.payer.settle();
  assert.equal(s.store.journal[0]!.status, "failed");
  assert.equal(s.store.journal[0]!.error, "proving failed");
  fake.land(fake.held[0]!);
  fake.mode = "ok";
  // Its note is gone, so even before the journal knows why, nothing else is sent.
  await assert.rejects(s.payer.pay([item("x", ana, 10)]), /may still land/);
  await s.payer.settle();
  assert.equal(s.store.journal[0]!.status, "settled");
});

test("when its note went to something else, the payment may use any note", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  fake.mode = "fail";
  const t = await s.payer.pay([item("x", ana, 10)]);
  fake.land({ hash: "0xaa", notes: t.notes as `0x${string}`[], outputs: [], publish() {} });
  await s.payer.settle();
  assert.equal(s.store.journal[0]!.dead, true);
  await fake.fund(s.keys, "USDC", $(50));
  fake.mode = "ok";
  await s.payer.pay([item("x", ana, 10)]);
  await s.payer.settle();
  assert.deepEqual(s.store.journal.map((x) => x.status), ["failed", "settled"]);
});

test("a clear refusal can be retried at once; silence only after a while", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  fake.mode = "refuse";
  const refused = await s.payer.pay([item("x", ana, 10)]);
  assert.equal(refused.status, "failed");
  assert.match(refused.error!, /fee moved/);
  fake.mode = "drop-before";
  assert.equal((await s.payer.pay([item("x", ana, 10)])).status, "sent");
  s.clock.now += NO_ANSWER_MS;
  await s.payer.settle();
  assert.equal(s.store.journal[1]!.status, "sent");
  s.clock.now += 1;
  await s.payer.settle();
  assert.equal(s.store.journal[1]!.status, "failed");
  fake.mode = "ok";
  await s.payer.pay([item("x", ana, 10)]);
  await s.payer.settle();
  assert.equal(s.store.journal[2]!.status, "settled");
});

test("nothing is sent unless the journal is stored first", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  const before = fake.submissions;
  s.store.broken = true;
  await assert.rejects(s.payer.pay([item("x", ana, 10)]), /disk full/);
  assert.equal(fake.submissions, before);
});

test("nothing is sent when the fee is too high, never settles, or the money is short", async () => {
  const s = await setup(fake, { maxFee: $(0.1) });
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  const before = fake.submissions;
  await assert.rejects(s.payer.pay([item("x", ana, 50)]), (e) => e instanceof NotEnough && e.missing > 0n);
  await assert.rejects(s.payer.pay([item("x", ana, 1), item("y", ben, 1, "USDT")]), /one token/);
  fake.fee.base = $(0.2);
  await assert.rejects(s.payer.pay([item("x", ana, 10)]), /above your limit/);
  assert.equal(fake.submissions, before);
  assert.deepEqual(s.store.journal, []);
});

test("adds notes until the fee is covered too", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  for (let i = 0; i < 5; i++) await fake.fund(s.keys, "USDC", $(1));
  // Three notes cover the payment, but with its fee it needs four, and four cost more.
  await s.payer.pay([item("x", ana, 2.99)]);
  await s.payer.settle();
  assert.equal(s.store.journal[0]!.status, "settled");
  assert.equal(s.store.journal[0]!.notes.length, 4);
});

test("never pays one token with another", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDT", $(50));
  await assert.rejects(s.payer.pay([item("x", ana, 10, "USDC")]), NotEnough);
});

test("two payments at once do not promise the same note", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  fake.mode = "hold";
  const [a, b] = await Promise.allSettled([s.payer.pay([item("x", ana, 10)]), s.payer.pay([item("y", ben, 10)])]);
  assert.equal(a.status, "fulfilled");
  assert.ok(b.status === "rejected" && b.reason instanceof NotEnough);
  assert.deepEqual(await s.payer.balance(), { USDC: 0n, USDT: 0n });
});

test("money already spent is not counted when the indexer lags behind", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  await s.payer.pay([item("x", ana, 10)]);
  await s.payer.settle();
  fake.indexerBlind = true;
  assert.equal((await s.payer.balance()).USDC, $(50 - 10 - 0.01 - 0.001 * 4));
});

test("a server that names other contracts, or switched BNB off, gets nothing", async () => {
  const other = "0x1111111111111111111111111111111111111111";
  for (const settings of [{ forwarderAddress: other }, { protocolAdapterAddress: other }, { transferLogicVerifyingKey: "11".repeat(32) }, { enabled: false }, { feeDiscoveryPk: 5 }]) {
    fake.settings = settings;
    const s = await setup(fake);
    await s.payer.balance();
    await fake.fund(s.keys, "USDC", $(50));
    const before = fake.submissions;
    await assert.rejects(s.payer.pay([item("x", ana, 10)]), /AnomaPay settings/);
    assert.equal(fake.submissions, before);
    fake.settings = {};
    await s.payer.pay([item("x", ana, 10)]); // and the bad answer is not remembered
  }
});

test("errors never contain the discovery key", async () => {
  const s = await setup(fake);
  const key = bytesToHex(s.wallet.keyring.discoveryKeyPair.privateKey).slice(2);
  fake.indexerStatus = 500;
  for (const indexer of [s.indexer, new Indexer({ url: "http://127.0.0.1:1" })]) {
    await assert.rejects(s.wallet.notes(indexer), (e: Error) => e instanceof ServiceError && !`${e.message}${e.stack}${JSON.stringify(e)}${String(e.cause)}`.includes(key));
  }
});

test("a chain that cannot be asked, or cannot tell, leaves the payment open and says so", async () => {
  let answer: () => Promise<{ state: "unclear" }> = async () => ({ state: "unclear" });
  const s = await setup(fake, { chain: { outcome: () => answer() } });
  await s.payer.balance();
  await fake.fund(s.keys, "USDC", $(50));
  fake.mode = "hold"; // no change to be seen either
  await s.payer.pay([item("x", ana, 10)]);
  s.clock.now += TOO_SLOW_MS * 2;
  assert.match((await s.payer.settle())[0]!, /could not be confirmed/);
  answer = () => Promise.reject(new Error("down"));
  assert.match((await s.payer.settle())[0]!, /could not be asked/);
  assert.equal(s.store.journal[0]!.status, "sent");
});

test("notes are picked to include one from every group", () => {
  const note = (nullifier: string, quantity: bigint) => ({ nullifier, quantity, token: "USDC" }) as unknown as Note;
  const notes = [note("a", 5n), note("b", 9n), note("c", 20n)];
  const ids = (total: bigint, groups: string[][]) => pickNotes(notes, total, groups)?.map((n) => n.nullifier).sort().join("");
  assert.equal(ids(20n, []), "c");
  assert.equal(ids(20n, [["a"]]), "ac");
  assert.equal(ids(4n, [["a", "b"]]), "b");
  assert.equal(ids(4n, [["a"], ["b"]]), "ab");
  assert.equal(ids(4n, [["a", "b"], ["b"]]), "b");
  assert.equal(ids(4n, [["z"]]), undefined);
  assert.equal(ids(35n, []), undefined);
});

test("a deposit arrives as private money, and its permit is fixed by its id", async () => {
  const s = await setup(fake);
  await s.payer.balance();
  const account = privateKeyToAccount(generatePrivateKey());
  const make = (id: string) => buildDeposit({ id, token: "USDT", amount: $(25), account, keyring: s.wallet.keyring, deadline: 1_900_000_000 });
  const [a, again, b] = [await make("d1"), await make("d1"), await make("d2")];
  assert.equal(a.permit.nonce, again.permit.nonce);
  assert.notEqual(a.permit.nonce, b.permit.nonce);
  await s.backend.submit(a.parameters);
  assert.deepEqual((await s.wallet.notes(s.indexer)).map((n) => n.nullifier), [a.note]);
  assert.deepEqual(await s.payer.balance(), { USDC: 0n, USDT: $(25) });
  await assert.rejects(buildDeposit({ id: "z", token: "USDT", amount: 0n, account, keyring: s.wallet.keyring, deadline: 1 }));
});

test("pay addresses are checked", () => {
  assert.equal(isPayAddress(ana.payAddress), true);
  assert.equal(isPayAddress(ana.payAddress.slice(0, -2)), false);
  assert.equal(isPayAddress("0x1111111111111111111111111111111111111111"), false);
});

test("through an unreliable service, everyone is paid exactly once", async () => {
  let failures = 0, refusedDuplicates = 0;
  for (let run = 1; run <= 60; run++) {
    let seed = run * 7919;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const s = await setup(fake);
    await s.payer.balance();
    for (let i = 0; i < 4; i++) await fake.fund(s.keys, "USDC", $(40));
    const people = await Promise.all([1, 2, 3, 4, 5].map(newWallet));
    for (const p of people) await s.held(p);
    const items = people.map((p, i) => item(`p${i}`, p, i + 1));
    const open = () => items.filter((i) => !s.store.journal.some((t) => t.status !== "failed" && t.items.some((x) => x.ref === i.ref)));
    const landLate = (i: number) => void (fake.land(fake.held.splice(i, 1)[0]!) || refusedDuplicates++);

    for (let round = 0; round < 40; round++) {
      // Mostly trouble, and the occasional success.
      fake.mode = (["hold", "fail", "drop-after", "drop-before", "refuse", "hold", "fail", "ok"] as const)[random(8)]!;
      const waiting = open();
      if (waiting.length) await s.payer.pay(waiting.slice(0, 1 + random(3))).catch(() => {});
      if (fake.held.length && random(3) === 0) landLate(random(fake.held.length));
      if (random(2)) await s.payer.settle();
      s.clock.now += random(3) * 3_600_000;
    }
    fake.mode = "ok";
    for (let i = 0; i < 10; i++) {
      s.clock.now += TOO_SLOW_MS + 1;
      await s.payer.settle();
      for (const i of open()) await s.payer.pay([i]).catch(() => {});
    }
    while (fake.held.length) landLate(0);
    await s.payer.settle();
    failures += s.store.journal.filter((t) => t.status === "failed").length;
    for (const [i, p] of people.entries()) assert.equal(await s.held(p), $(i + 1), `run ${run}, person ${i}`);
    assert.deepEqual(open(), [], `run ${run}`);
  }
  assert.ok(failures > 50 && refusedDuplicates > 20, `too easy: ${failures} failures, ${refusedDuplicates} refused duplicates`);
});

test("the dashboard's own Pay Address check agrees with the SDK's", async () => {
  assert.ok(checkedWithoutSdk(ana.payAddress));
  const cases = ["", "1", ana.payAddress.slice(1), `${ana.payAddress}1`, `1${ana.payAddress}`, ana.payAddress.replace(/.$/, "0"), ` ${ana.payAddress}`];
  for (let i = 0; i < 30; i++) {
    const keys = crypto.getRandomValues(new Uint8Array(PAY_KEYS_BYTES));
    if (i % 5 === 0) keys.fill(0, 0, i / 5);
    const good = payAddress(keys);
    const at = 1 + ((i * 7) % (good.length - 2));
    cases.push(good, good.slice(0, at) + (good[at] === "a" ? "b" : "a") + good.slice(at + 1), good.slice(0, at) + good[at + 1] + good[at] + good.slice(at + 2));
  }
  assert.ok(cases.filter((c) => isPayAddress(c)).length >= 30);
  for (const c of cases) assert.equal(checkedWithoutSdk(c), isPayAddress(c), c);
});
