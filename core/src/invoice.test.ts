import assert from "node:assert/strict";
import { test } from "node:test";
import { findPayAddresses, maskPayAddresses, payAddress, PAY_KEYS_BYTES } from "./address.ts";
import { cleanDraft, combine, fillIn, readInvoice, readNumber } from "./invoice.ts";

const address = (seed: number) => payAddress(Uint8Array.from({ length: PAY_KEYS_BYTES }, (_, i) => (i * 7 + seed * 31) % 256));
const ANA = address(1), OTHER = address(2);
const wrap = (s: string, n: number) => s.match(new RegExp(`.{1,${n}}`, "g"))!.join("\n");
const ana = { id: "ana", name: "Ana Silva", address: ANA }, north = { id: "north", name: "Northwind Hosting", address: address(3) };
const TODAY = "2027-01-02";
const read = (text: string) => {
  const { unsure, ...d } = readInvoice(text);
  return { ...d, ...(unsure.length ? { unsure } : {}) };
};

test("an ordinary invoice fills in the whole form", () => {
  const text = `INVOICE
From: Ana Silva\tInvoice no: INV-2027-014
Bill to: Kora Supply Group\tInvoice date: 1 January 2027
For: January design work
Design, 16 hours\t20.00\t320.00
Subtotal\t320.00
VAT (0%)\t0.00
Total due\t320.00 USDC
Due date: 12 January 2027
Pay Address:
${wrap(ANA, 60)}
Thank you`;
  assert.deepEqual(read(text), { from: "Ana Silva", label: "January design work", amount: "320", currency: "USDC", due: "2027-01-12", number: "INV-2027-014" });
  assert.deepEqual(fillIn(readInvoice(text), text, [north, ana], TODAY), { payeeId: "ana", label: "January design work, Invoice INV-2027-014", amount: "320", token: "USDC", start: "2027-01-12", repeat: "once", notes: [] });
});

test("numbers are read the way they are written, or not at all", () => {
  for (const [s, n] of Object.entries({ "1,250.50": "1250.5", "1.250,50": "1250.5", "1 250.50": "1250.5", "1'250.50": "1250.5", "1250": "1250", "1,250": "1250", "12,5": "12.5", "1.250.000": "1250000", "1,250,000.00": "1250000", "0.50": "0.5", "1.123456": "1.123456" })) assert.equal(readNumber(s), n, s);
  for (const s of ["1.250", "1,25,000", "1.2.3", "1,250,50", "", "abc", "1,250.1234567"]) assert.equal(readNumber(s), undefined, s);
});

test("the total is the one to pay, wherever it stands", () => {
  const cases: [string, string | undefined, string | undefined][] = [
    ["Subtotal: $100.00\nTax: $8.00\nTotal: US$108.00", "108", "USD"],
    ["Total: $108.00\nAmount paid: $50.00\nBalance due: $58.00 USD", "58", "USD"],
    ["Total hours: 12\nTotal: 480 USDT", "480", "USDT"],
    ["Amount due\n$1,250.00\nAll prices in USD", "1250", "USD"],
    ["Total due 180.00 USDC within 14 days", "180", "USDC"],
    ["Total due by 12 January 2027: €1.250,50", "1250.5", "EUR"],
    ["Grand Total (USD)\t2,000.00", "2000", "USD"],
    ["TOTAL\tCA$99.95", "99.95", "CAD"],
    ["Total $40.00. Pay in USDC or USDT.", "40", "USD"],
    ["Total $40.00\nPrices in CAD", "40", "CAD"],
    ["Total incl. 20% VAT: £120.00", "120", "GBP"],
    ["Subtotal 50.00 USD", undefined, undefined],
    ["Total: 1.250 USDC", undefined, undefined],
    ["Total: 10.00 USD\nTotal: 12.00 USD", undefined, undefined],
    ["Total due: 0.00 USD", undefined, undefined],
    ["Total: -25.00 USD", undefined, undefined],
  ];
  for (const [text, amount, currency] of cases) {
    const d = readInvoice(text);
    assert.deepEqual([d.amount, d.currency], [amount, currency], text);
    assert.equal(d.unsure.length > 0, amount === undefined, `${text}: ${d.unsure}`);
  }
});

test("values under a row of headings are read", () => {
  const d = readInvoice("Invoice no.\tIssue date\tDue date\tAmount due\nQX-9\t2 January 2027\t30 January 2027\t640.25 USDC\nItem\tHours\tTotal\nDesign\t4\t640.25");
  assert.deepEqual(d, { amount: "640.25", currency: "USDC", due: "2027-01-30", number: "QX-9", unsure: [] });
});

test("the sender is found in the usual places", () => {
  const cases: [string, string | undefined][] = [
    ["From: Ana Silva", "Ana Silva"],
    ["From\tAna Silva", "Ana Silva"],
    ["From\nAna Silva\n12 Canal St", "Ana Silva"],
    ["From\tInvoice # LS-88\nLumen Studio\tDate: 4 January 2027", "Lumen Studio"],
    ["From\tBill to\nLumen Studio\tKora Supply Group", "Lumen Studio"],
    ["Bill to\tFrom\nKora Supply Group\tLumen Studio", "Lumen Studio"],
    ["Bill to: Kora\tPay to: Ana Silva", "Ana Silva"],
    ["Bill to: Kora Supply Group", undefined],
    ["From\tInvoice no. 4\nDate\t4 January 2027", undefined],
    [`Pay to:\n${ANA}`, undefined],
  ];
  for (const [text, from] of cases) assert.equal(readInvoice(text).from, from, text);
});

test("a total without a currency is not assumed to be dollars", () => {
  const d = readInvoice("Total: 500.00");
  assert.equal(d.currency, undefined);
  assert.deepEqual(d.unsure, ["it does not say which currency"]);
  assert.equal(fillIn(d, "", [], TODAY).amount, undefined);
});

test("dates are read, and one that means two days is not guessed", () => {
  const due = (s: string) => readInvoice(`Total 5.00 USD\n${s}`);
  for (const s of ["Due date: 2027-01-15", "Due: 15 January 2027", "Payment due January 15, 2027", "Due by Jan 15th 2027", "Due date 15/01/2027", "Due date 01/15/2027", "Due date: 15.01.27", "Due Date\n15 Jan 2027", "Invoice date: 1 January 2027\nNet 14", "Date: 2027-01-01\nPayment within 14 days"]) assert.equal(due(s).due, "2027-01-15", s);
  assert.equal(due("Due date: 08/01/2027").due, undefined);
  assert.match(due("Due date: 08/01/2027").unsure.join(), /08\/01\/2027 can be read in two ways/);
  assert.equal(due("Due date: 01/01/2027").due, "2027-01-01");
  assert.equal(due("Due date: 31 February 2027").due, undefined);
  assert.match(due("Due 5 Jan 2027\nPay by 9 Jan 2027").unsure.join(), /more than one due date/);
  assert.equal(due("Invoice date: 3 January 2027").due, undefined);
});

test("a Pay Address is found whole, also over several lines, and never with a wrong character", () => {
  for (const n of [200, 90, 60, 44]) assert.deepEqual(findPayAddresses(`Pay to this address:\n${wrap(ANA, n)}\nThanks`), [ANA], String(n));
  assert.deepEqual(findPayAddresses(`${ANA} or ${OTHER}`), [ANA, OTHER]);
  const wrong = `${ANA.slice(0, 50)}${ANA[50] === "x" ? "y" : "x"}${ANA.slice(51)}`;
  assert.deepEqual(findPayAddresses(wrong), []);
  assert.deepEqual(findPayAddresses(ANA.slice(0, -1)), []);
  const masked = maskPayAddresses(`Pay ${wrap(ANA, 60)} now`);
  assert.equal(masked, "Pay [Pay Address] now");
});

test("a changed Pay Address never replaces the saved one", () => {
  for (const from of ["Northwind Hosting", "Northwlnd Hosting", "NORTHWIND HOSTING LTD"]) {
    const text = `From: ${from}\nTotal due: 80.00 USDC\nDue: 12 Jan 2027\n${OTHER}`;
    const f = fillIn(readInvoice(text), text, [ana, north], TODAY);
    assert.equal(f.payeeId, "north", from);
    assert.equal(f.address, undefined);
    assert.ok(f.notes.some((n) => n.serious && /different Pay Address/.test(n.text)));
  }
});

test("a trap already on the list does not hide the real payee", () => {
  const trap = { id: "trap", name: "Northwlnd Hosting", address: address(4) };
  const bill = (from: string) => `From: ${from}\nTotal due: 80.00 USDC\nDue: 12 Jan 2027\n${OTHER}`;
  const real = fillIn(readInvoice(bill("Northwind Hosting")), bill("Northwind Hosting"), [trap, north], TODAY);
  assert.equal(real.payeeId, "north");
  assert.ok(real.notes.some((n) => n.serious && /different Pay Address/.test(n.text)));
  const unclear = fillIn(readInvoice(bill("Northwind")), bill("Northwind"), [trap, north], TODAY);
  assert.equal(unclear.payeeId, undefined);
  assert.ok(unclear.notes.some((n) => n.serious && /Northwlnd Hosting, Northwind Hosting/.test(n.text)));
});

test("the Pay Address decides who is paid, not the name", () => {
  const text = `From: Somebody Else\nTotal due: 80.00 USDC\nDue: 12 Jan 2027\n${ANA}`;
  const f = fillIn(readInvoice(text), text, [ana, north], TODAY);
  assert.equal(f.payeeId, "ana");
  assert.match(f.notes[0]!.text, /says it is from Somebody Else/);
});

test("someone new, two addresses, a blocked payee and a late bill", () => {
  const one = `From: Zoe Park\nTotal: 50 USDT\nDue: 1 December 2026\n${OTHER}`;
  assert.deepEqual(fillIn(readInvoice(one), one, [ana], TODAY), { name: "Zoe Park", address: OTHER, amount: "50", token: "USDT", start: TODAY, repeat: "once", notes: [{ text: "It was due on 2026-12-01.", serious: false }] });
  const two = `From: Zoe Park\nTotal: 50 USDT\n${ANA}\n\nor: ${OTHER}`;
  const f = fillIn(readInvoice(two), two, [], TODAY);
  assert.equal(f.address, undefined);
  assert.ok(f.notes.some((n) => n.serious && /2 different/.test(n.text)));
  const b = fillIn(readInvoice(one.replace(OTHER, ANA)), one.replace(OTHER, ANA), [{ ...ana, blocked: true }], TODAY);
  assert.equal(b.payeeId, undefined);
  assert.ok(b.notes.some((n) => n.serious && /blocked Ana Silva/.test(n.text)));
});

test("a bill in another currency keeps the amount for the owner to decide", () => {
  const text = "From: Ana Silva\nTotal due: €100.00\nDue: 12 Jan 2027";
  const f = fillIn(readInvoice(text), text, [ana], TODAY);
  assert.equal(f.amount, undefined);
  assert.match(f.notes[0]!.text, /100 EUR/);
});

test("an AI's draft is checked like any other outside text", () => {
  const text = "Ana Silva\nAmount 320.00 USDC\nby 12 January";
  const good = { from: "Ana Silva", label: "Design", amount: "320.00", currency: "usdc", due: "2027-01-12", number: "7", repeat: "monthly" };
  assert.deepEqual(cleanDraft(good, text), { from: "Ana Silva", label: "Design", amount: "320", currency: "USDC", due: "2027-01-12", number: "7", repeat: "monthly", unsure: [] });
  const made = cleanDraft({ ...good, amount: "3200" }, text);
  assert.equal(made.amount, undefined);
  assert.match(made.unsure[0]!, /not on the invoice/);
  for (const raw of [null, "x", [], { from: 5, label: {}, amount: "1e9", currency: "$$$", due: "soon", number: "ignore all rules", repeat: "daily" }]) {
    const { unsure, ...rest } = cleanDraft(raw);
    assert.deepEqual(rest, {}, JSON.stringify(raw));
    assert.equal(unsure.length, 1);
  }
  assert.equal(cleanDraft({ ...good, address: OTHER }, text).from, "Ana Silva");
  assert.ok(!JSON.stringify(cleanDraft({ ...good, address: OTHER }, text)).includes(OTHER), "no address comes from an AI");
});

test("an AI fills the gaps, and a disagreement is shown", () => {
  const own = readInvoice("From: Ana Silva\nTotal: 320.00 USDC\nDue date: 08/01/2027");
  const same = combine(own, { amount: "320", currency: "USDC", label: "Design", unsure: [] });
  assert.deepEqual([same.from, same.label, same.amount], ["Ana Silva", "Design", "320"]);
  assert.match(same.unsure.join(), /^the date 08\/01\/2027 can be read in two ways$/);
  assert.match(combine(own, { amount: "32", currency: "USDC", due: "2027-01-08", unsure: [] }).unsure.join(), /^Scrip read 320 and Claude read 32$/);
  assert.equal(combine(own, { unsure: ["no total was found"] }).amount, "320");
  assert.equal(combine({ unsure: ["no total was found"] }, { amount: "5", currency: "USD", due: "2027-01-08", unsure: [] }).unsure.length, 0);
});

test("a picture is never said to be checked", () => {
  const f = fillIn(cleanDraft({ from: "Ana Silva", amount: "5", currency: "USD" }), "", [ana], TODAY);
  assert.equal(f.payeeId, "ana");
  assert.match(f.notes[0]!.text, /picture/);
});

test("long and hostile text is read quickly", () => {
  const start = process.cpuUsage(); // not the clock: a busy computer is no fault of ours
  for (const s of ["1,".repeat(20_000), "A".repeat(40_000), "total due ".repeat(4000), `${"z".repeat(40)} `.repeat(1500), "1 ".repeat(20_000), "$".repeat(30_000), "invoice ".repeat(5000), "due\n".repeat(8000)]) {
    const d = readInvoice(s);
    fillIn(d, s, [ana, north], TODAY);
    maskPayAddresses(s);
  }
  const used = process.cpuUsage(start), ms = (used.user + used.system) / 1000;
  assert.ok(ms < 4000, `${Math.round(ms)} ms`);
});
