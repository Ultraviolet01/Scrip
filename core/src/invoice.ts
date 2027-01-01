// Reads an invoice's text with plain code, on the owner's own computer: no AI and no network.
// What it is not sure of it leaves out. The result only fills in a form that the owner checks.

import { findPayAddresses, isPayAddress } from "./address.ts";
import { addDays } from "./dates.ts";
import { foldLetters, printable } from "./steer.ts";
import type { Day, Payee, Repeat, Token } from "./types.ts";
import { looksLike } from "./warnings.ts";

/** What an invoice says. Anything missing was not found or not clear. */
export interface Draft {
  from?: string;
  label?: string;
  /** A plain decimal, such as "1250.5". */
  amount?: string;
  /** "USD", "EUR", "USDC"… */
  currency?: string;
  due?: Day;
  number?: string;
  repeat?: Repeat;
  /** Why something is missing, for the owner. */
  unsure: string[];
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE = new RegExp(
  [
    "(?<iso>\\b20\\d\\d-\\d\\d-\\d\\d\\b)",
    `(?<d1>\\b\\d{1,2})(?:st|nd|rd|th)?[ -](?:of )?(?<m1>${MONTH}),?[ -](?<y1>20\\d\\d)\\b`,
    `\\b(?<m2>${MONTH}) (?<d2>\\d{1,2})(?:st|nd|rd|th)?,? (?<y2>20\\d\\d)\\b`,
    "\\b(?<a>\\d{1,2})(?<sep>[/.-])(?<b>\\d{1,2})\\k<sep>(?<y3>(?:20)?\\d\\d)\\b",
  ].join("|"),
  "gi",
);

const calendar = (y: number, m: number, d: number): Day | undefined => {
  const day = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const at = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day ? day : undefined;
};

interface Found { at: number; end: number; text: string; day?: Day }

/** Every date in the text. 08/01/2027 is two different days depending on the country, so it is found without a day. */
function dates(text: string): Found[] {
  return [...text.matchAll(DATE)].map((m) => {
    const g = m.groups!;
    let day: Day | undefined;
    if (g["iso"]) day = calendar(...(g["iso"].split("-").map(Number) as [number, number, number]));
    else if (g["m1"] || g["m2"]) day = calendar(Number(g["y1"] ?? g["y2"]), MONTHS.indexOf((g["m1"] ?? g["m2"])!.slice(0, 3).toLowerCase()) + 1, Number(g["d1"] ?? g["d2"]));
    else {
      const a = Number(g["a"]), b = Number(g["b"]), y = Number(g["y3"]!.slice(-2)) + 2000;
      if (g["sep"] === "." || a > 12 || a === b) day = calendar(y, b, a); // with dots, the day always comes first
      else if (b > 12) day = calendar(y, a, b);
    }
    return { at: m.index, end: m.index + m[0].length, text: m[0], ...(day ? { day } : {}) };
  });
}

const CODES = "USDC|USDT|USD|EUR|GBP|NGN|CAD|AUD|NZD|SGD|HKD|INR|JPY|CNY|BRL|ZAR|KES|GHS|CHF|SEK|NOK|DKK|PLN|TRY|MXN|AED|BNB|ETH|BTC|SOL";
const SYMBOLS: Record<string, string> = { "$": "$", "€": "EUR", "£": "GBP", "₦": "NGN", "₹": "INR", "¥": "JPY", "US$": "USD", "CA$": "CAD", "C$": "CAD", "A$": "AUD", "AU$": "AUD", "NZ$": "NZD", "S$": "SGD", "HK$": "HKD", "R$": "BRL" };
const MARK = `\\b(?:${CODES})\\b|(?:US|CA|C|AU|A|NZ|S|HK|R)?\\$|[€£₦₹¥]`;
const MONEY = new RegExp(`(?<before>${MARK})?[ ]?(?<minus>[-−–(])?(?<before2>${MARK})?[ ]?(?<![\\w.,/-])(?<n>\\d(?:[\\d.,'’ ]*\\d)?)(?![\\w/]|[.,-]\\d)(?<percent> ?%)?(?:[ ]?(?<after>${MARK}))?`, "gi");

/** "1,250.50", "1.250,50" and "1 250.50" are the same number. "1.250" may be two different ones, so it is none. */
export function readNumber(text: string): string | undefined {
  const s = text.replace(/[ '’]/g, "");
  const plain = (whole: string, rest = "") => {
    const r = rest.replace(/0+$/, "");
    return `${whole.replace(/^0+(?=\d)/, "")}${r ? `.${r}` : ""}`;
  };
  let m;
  if (/^\d{1,12}$/.test(s)) return plain(s);
  if ((m = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,6}))?$/.exec(s))) return plain(m[1]!.replaceAll(",", ""), m[2]);
  if ((m = /^(\d{1,3}(?:\.\d{3})+),(\d{1,2})$/.exec(s))) return plain(m[1]!.replaceAll(".", ""), m[2]);
  if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) return plain(s.replaceAll(".", ""));
  if ((m = /^(\d{1,12})[.,](\d{1,2})$/.exec(s))) return plain(m[1]!, m[2]);
  if ((m = /^(\d{1,12})\.(\d{4,6})$/.exec(s))) return plain(m[1]!, m[2]);
  return undefined;
}

interface Sum { text: string; value?: string; currency?: string; exact: boolean }

function sums(text: string): Sum[] {
  // Dates hold numbers too.
  let rest = text;
  for (const d of dates(text)) rest = rest.slice(0, d.at) + "\t".repeat(d.end - d.at) + rest.slice(d.end);
  return [...rest.matchAll(MONEY)].filter((m) => !m.groups!["percent"]).map((m) => {
    const g = m.groups!;
    const mark = (g["before"] ?? g["before2"] ?? g["after"])?.toUpperCase();
    const currency = mark && (SYMBOLS[mark] ?? mark);
    const value = g["minus"] ? undefined : readNumber(g["n"]!);
    return { text: m[0].trim(), ...(value === undefined ? {} : { value }), ...(currency ? { currency } : {}), exact: Boolean(mark) || /[.,]\d{2}$/.test(g["n"]!) };
  });
}

const TOTALS = [
  /\b(?:(?:total )?(?:amount|balance|total)(?: now)? (?:due|payable|owed|owing)|total to pay|to pay|please pay)\b/i,
  /\b(?:(?:grand|invoice) total|total amount|total incl\w*)\b/i,
  /(?<!sub[- ]?)\btotal\b(?! (?:tax|vat|gst|hours?|qty|quantity|items?|discount|paid|excl))/i,
];
const DUE = /\b(?:due date|date due|due (?:on|by|before)|payment due|pay(?:able)? (?:by|before|until|no later than)|due)\b/gi;
const TERMS = /\b(?:net|within|due in)[ :]*(\d{1,3})(?: ?days?)?\b/i;
const ISSUED = /\b(?:invoice date|date of issue|issue date|issued(?: on)?|date)\b[ :]*/i;
const NUMBER = /\binvoice(?: ?(?:no\.?|number|num\.?|id|ref(?:erence)?\.?|nr\.?))?[ \t]*[:#]?[ \t]*#?((?=[A-Z0-9/_.-]*\d)[A-Z0-9][A-Z0-9/_.-]{0,30})/gi;
const FROM = /^(?:(?:bill )?from|seller|vendor|supplier|(?:billed|issued|sent) by|pay(?:able)? to|payee)(?: ?: ?(.*)|$)/i;
/** Words that label something else on an invoice, so they are not a name. */
const LABEL = /:|^(?:invoice|bill(?:ed)?|ship|sold|customer|client|to|for|date|due|issued?|number|no\.?|total|amount|balance|payment|pay|terms|tax|vat|page|description|item|from|details?)\b/i;
const ABOUT = /^(?:for|re|subject|description|project|services?)[ \t]*:[ \t]*([^\t]+)/i;

const HEADING = /^(?:(?:(?:total )?(?:amount|balance)|total) (?:due|payable)|(?:payment )?due(?: date)?|date due|invoice (?:no\.?|number|date|#)|(?:date of issue|issue date))$/i;

const clip = (s: string, n: number) => printable(s).slice(0, n).trim();

/** Reads what it can. Cells that stood apart on one line are separated by tabs. */
export function readInvoice(text: string): Draft {
  const lines = text.normalize("NFKC").split(/\r?\n/).map((l) => l.replace(/[^\S\t]+/g, " ").trim()).filter(Boolean);
  // A row of headings with its values in the row under it: read each as a line of its own.
  for (const [i, line] of [...lines.entries()]) {
    const heads = line.split(/\t+/), values = lines[i + 1]?.split(/\t+/) ?? [];
    if (heads.length < 2 || heads.length !== values.length || /\d/.test(line)) continue;
    heads.forEach((head, j) => void (HEADING.test(head.trim()) && lines.push(`${head.trim()}: ${values[j]!.trim()}`)));
  }
  const all = lines.join("\n");
  const out: Draft = { unsure: [] };

  for (const label of TOTALS) {
    const found = lines.flatMap((line, i) => {
      const m = label.exec(line);
      if (!m) return [];
      const here = sums(line.slice(m.index + m[0].length));
      // The amount can stand under its label, alone on its line.
      const next = here.length ? [] : sums(lines[i + 1] ?? "").filter((s) => s.text === lines[i + 1]!.replace(/^[:\t ]+/, ""));
      const pick = here.findLast((s) => s.exact) ?? here.at(-1) ?? next[0];
      return pick ? [pick] : [];
    });
    if (!found.length) continue;
    const values = new Set(found.map((s) => s.value));
    const [value] = values;
    if (values.size > 1) out.unsure.push("it shows more than one total");
    else if (value === undefined) out.unsure.push(`"${clip(found[0]!.text, 30)}" can be read in two ways`);
    else if (Number(value) === 0) out.unsure.push("it says nothing is left to pay");
    else {
      out.amount = value;
      const currency = found.find((s) => s.currency)?.currency ?? "$";
      if (currency !== "$") out.currency = currency;
      else {
        const codes = [...new Set([...all.matchAll(new RegExp(`\\b(?:${CODES})\\b`, "g"))].map((c) => c[0]))];
        const other = codes.filter((c) => c !== "USD");
        if (codes.length === 1) out.currency = codes[0]!;
        else if (found.some((s) => s.currency) && other.every((c) => c === "USDC" || c === "USDT")) out.currency = "USD";
        else out.unsure.push("it does not say which currency");
      }
    }
    break;
  }
  if (!out.amount && !out.unsure.length) out.unsure.push("no total was found");

  const after = (line: string, next: string | undefined, at: number) => dates(line).find((d) => d.at >= at) ?? (line.slice(at).replace(/[: \t]/g, "") ? undefined : dates(next ?? "").find((d) => d.at === 0));
  const due = lines.flatMap((line, i) => [...line.matchAll(DUE)].flatMap((m) => after(line, lines[i + 1], m.index + m[0].length) ?? []));
  const days = new Set(due.map((d) => d.day));
  if (days.size === 1 && due[0]!.day) out.due = due[0]!.day;
  else if (days.size > 1) out.unsure.push("it shows more than one due date");
  else if (due.length) out.unsure.push(`the date ${due[0]!.text} can be read in two ways`);
  else {
    const term = TERMS.exec(all);
    const issued = lines.flatMap((line, i) => { const m = ISSUED.exec(line); return m ? (after(line, lines[i + 1], m.index + m[0].length) ?? []) : []; })[0];
    if (term && issued?.day) out.due = addDays(issued.day, Number(term[1]));
  }

  const number = [...all.matchAll(NUMBER)].map((m) => m[1]!.replace(/[.\-/_]+$/, "")).find((n) => !dates(n).length);
  if (number) out.number = number;
  const about = lines.map((l) => ABOUT.exec(l)?.[1]).find(Boolean);
  if (about) out.label = clip(about, 80);
  const rows = lines.map((l) => l.split(/\t+/).map((c) => c.trim()));
  const from = rows.flatMap((row, i) => row.flatMap((cell, j) => {
    const m = FROM.exec(cell);
    if (!m) return [];
    // After its label, in the next cell, or under it.
    const near = m[1] ? [m[1]] : [row[j + 1], rows[i + 1]?.[j]].filter((c) => c && !LABEL.test(c));
    return near.slice(0, 1);
  })).find((s): s is string => Boolean(s) && /\p{L}{2}/u.test(s!) && s!.length <= 80 && !isPayAddress(s!));
  if (from) out.from = clip(from, 80);
  return out;
}

/**
 * Keeps only well-formed values of a draft made by an AI. Given the invoice's text, an amount
 * that is not printed on it is dropped.
 */
export function cleanDraft(raw: unknown, text?: string): Draft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Draft = { unsure: [] };
  const word = (k: string, n: number) => (typeof r[k] === "string" ? clip(r[k], n) : "");
  const from = word("from", 80), label = word("label", 80), number = word("number", 31), currency = word("currency", 5).toUpperCase(), due = word("due", 10);
  const amount = /^\d{1,12}(\.\d{1,6})?$/.test(word("amount", 20)) ? readNumber(word("amount", 20)) : undefined;
  if (from) out.from = from;
  if (label) out.label = label;
  if (/^[A-Z0-9/_.#-]*\d[A-Z0-9/_.#-]*$/i.test(number)) out.number = number;
  if (/^\d{4}-\d\d-\d\d$/.test(due) && calendar(...(due.split("-").map(Number) as [number, number, number]))) out.due = due;
  if (["once", "weekly", "biweekly", "monthly", "yearly"].includes(word("repeat", 10))) out.repeat = word("repeat", 10) as Repeat;
  if (amount && Number(amount) > 0) {
    if (text !== undefined && !sums(text.normalize("NFKC")).some((s) => s.value === amount)) out.unsure.push(`Claude read ${amount}, but that number is not on the invoice`);
    else {
      out.amount = amount;
      if (/^[A-Z]{3,4}$/.test(currency)) out.currency = currency;
      else out.unsure.push("it does not say which currency");
    }
  } else out.unsure.push("no total was found");
  return out;
}

/** What plain code found, completed by what an AI read. */
export function combine(own: Draft, ai: Draft): Draft {
  const { unsure: doubts, ...found } = own;
  const out: Draft = { ...found, ...ai, unsure: ai.amount || !own.amount ? [...ai.unsure] : [...doubts] };
  if (own.amount && ai.amount && own.amount !== ai.amount) out.unsure.push(`Scrip read ${own.amount} and Claude read ${ai.amount}`);
  if (!out.due) out.unsure.push(...doubts.filter((d) => d.includes("date") && !out.unsure.includes(d)));
  return out;
}

/** The form, filled in as far as the invoice allows. */
export interface Filled {
  /** One of the owner's payees. */
  payeeId?: string;
  name?: string;
  address?: string;
  label?: string;
  amount?: string;
  token?: Token;
  start?: Day;
  repeat: Repeat;
  /** To read before going on. A serious one is a common sign of fraud. */
  notes: { text: string; serious: boolean }[];
}

/** Matches a draft with the owner's payees. A saved Pay Address always wins over the one on the invoice. The text is empty for a picture. */
export function fillIn(draft: Draft, text: string, payees: (Pick<Payee, "id" | "name" | "address"> & { blocked?: boolean })[], today: Day): Filled {
  const out: Filled = { repeat: draft.repeat ?? "once", notes: [] };
  const note = (text: string, serious = false) => void out.notes.push({ text, serious });
  const addresses = findPayAddresses(text);
  const fold = (s: string) => foldLetters(printable(s)).toLowerCase();
  const body = fold(text);
  const from = draft.from && printable(draft.from);
  const alike = payees.filter((p) => (from ? looksLike(from, p.name) : p.name.length >= 4 && body.includes(fold(p.name))));
  const same = alike.filter((p) => from && fold(p.name) === fold(from));
  const named = same.length ? same : alike;

  const owner = addresses.length === 1 ? payees.find((p) => p.address === addresses[0]) : undefined;
  const known = owner ?? (named.length === 1 ? named[0] : undefined);
  if (addresses.length > 1) note(`It shows ${addresses.length} different Pay Addresses. Ask them which one is theirs, on a number you already have.`, true);
  if (known?.blocked) note(`You blocked ${printable(known.name)}.`, true);
  else if (known) {
    out.payeeId = known.id;
    if (!owner && addresses.length === 1) note(`It asks for a different Pay Address than the one you saved for ${printable(known.name)}. This is how most invoice fraud works. The saved one is filled in. If they really moved, call them first, then change it under Rules.`, true);
    if (owner && from && !looksLike(from, owner.name)) note(`It says it is from ${from}, but this Pay Address is ${printable(owner.name)}'s on your list.`);
  } else {
    if (named.length > 1) note(`It could be from any of these on your list: ${named.map((p) => printable(p.name)).join(", ")}. Choose the right one yourself.`, true);
    if (from) out.name = from;
    if (addresses.length === 1) out.address = addresses[0]!;
    if (text && !addresses.length) note("It has no Pay Address. Ask them for it.");
  }

  if (!text) note("This is a picture, so Scrip could not check its words or its Pay Address. Look at them yourself.");

  const number = draft.number && `Invoice ${draft.number}`;
  const label = clip([draft.label, number].filter(Boolean).join(", "), 80);
  if (label) out.label = label;

  if (draft.amount && draft.currency) {
    if (draft.currency === "USDT") [out.amount, out.token] = [draft.amount, "USDT"];
    else if (draft.currency === "USDC" || draft.currency === "USD") [out.amount, out.token] = [draft.amount, "USDC"];
    else note(`The total is ${draft.amount} ${draft.currency}. Scrip pays in USDC and USDT, so type the amount you agreed.`);
  }
  for (const u of draft.unsure) note(`Please check: ${u}.`);
  if (draft.due) {
    out.start = draft.due < today ? today : draft.due;
    if (draft.due < today) note(`It was due on ${draft.due}.`);
  } else if (!draft.unsure.some((u) => u.includes("date"))) note("No due date was found.");
  return out;
}
