// Words, numbers and small pieces that every page shares.

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ContractChange } from "@scrip/agent/allowance";
import { formatUnits } from "viem";
import { Sign } from "./icons.tsx";
import type { Action } from "./model/act.ts";
import type { Row, Status, View } from "./model/view.ts";
import type { Source } from "./source.ts";
import type { ContractNow, Found, Step } from "./wallet.ts";

export interface Desk {
  view: View;
  demo: boolean;
  /** "/demo" or "/app". */
  base: string;
  /** True while a change is being saved. */
  busy: boolean;
  /** Saves one change. Resolves to false when it was refused; the reason is shown. */
  act: (a: Action, done?: string) => Promise<string | boolean>;
  /** Changes the allowance contract. Your own wallet signs it; the demo just does it. */
  contract: (c: ContractChange, wallet?: Found, step?: (s: Step) => void) => Promise<void>;
  /** Reads the contract through the owner's own wallet. */
  look: (wallet: Found, step?: (s: Step) => void) => Promise<ContractNow>;
  newPayment: (payeeId?: string) => void;
  editPayee: (id?: string) => void;
  /** Has Claude read an invoice. Not in the demo. */
  read?: Source["read"];
  /** Connects or stops the alerts. Not in the demo. */
  alerts?: Source["alerts"];
  refresh: () => Promise<void>;
  /** A short word at the bottom of the screen. */
  say: (text: string) => void;
}
export const DeskContext = createContext<Desk | null>(null);
export const useDesk = (): Desk => useContext(DeskContext)!;

/** "1,234.50". Anything smaller than a cent is cut off. */
export function amount(n: bigint, places = 2): string {
  const unit = 10n ** BigInt(18 - places), size = (n < 0n ? -n : n) / unit;
  const digits = size.toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places).replace(/\B(?=(\d{3})+$)/g, ",");
  return `${n < 0n && size > 0n ? "−" : ""}${whole}${places ? `.${digits.slice(-places)}` : ""}`;
}
/** A payment or a limit, never cut off: "700.00", "0.123456". */
export const exact = (n: bigint) => {
  const places = formatUnits(n, 18).split(".")[1]?.length ?? 0;
  return amount(n, Math.max(2, places));
};
/** The same without needless cents: "700", "99.50". */
export const short = (n: bigint) => (n % 10n ** 18n === 0n ? amount(n, 0) : exact(n));
/** For typing and for files: "1234.5". */
export const plain = (n: bigint) => formatUnits(n, 18);

const british = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", o);
const DATE = british({ day: "numeric", month: "short", timeZone: "UTC" }), FULL = british({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const HERE = british({ weekday: "long", day: "numeric", month: "long" }), CLOCK = british({ hour: "2-digit", minute: "2-digit" });
/** Payment dates are calendar days in UTC. */
export const day = (d: string) => DATE.format(new Date(`${d}T00:00:00Z`));
export const longDay = (ms: number) => FULL.format(ms);
/** The day and the time of a moment, where the reader is. */
export const localDay = (ms: number) => HERE.format(ms);
export const clock = (ms: number) => CLOCK.format(ms);
export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  for (const [size, name] of [[86_400, "day"], [3600, "hour"], [60, "minute"]] as const) {
    if (s >= size) return `${count(Math.round(s / size), name)} ago`;
  }
  return "just now";
}
export const cut = (s: string, head = 6, tail = 4) => (s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`);
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "first payment" as the start of a line. */
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** An amount of money. "?" when it is not known. */
export function Sum({ n, token, size = "", full = false }: { n: bigint | undefined; token: string; size?: "" | "large" | "giant"; full?: boolean }) {
  return <span className={`sum ${size}`}>{n === undefined ? "?" : full ? exact(n) : amount(n)}<i>{token}</i></span>;
}

export type Tone = "ink" | "good" | "ask" | "bad" | "dull";
export const Stamp = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`stamp is-${tone}`}>{children}</span>;

const STATUS: Record<Status, [Tone, string]> = {
  auto: ["ink", "Pays by itself"], approved: ["good", "You said yes"], approval: ["ask", "Needs your yes"], asks: ["ask", "Will ask you"], paused: ["dull", "Paused"], blocked: ["bad", "Blocked"], waiting: ["dull", "Waiting"], late: ["ask", "Late"], sending: ["ink", "On its way"],
};
export function StatusStamp({ status, short: lacking }: { status: Status; short?: boolean }) {
  const [tone, text] = lacking ? ["bad", "Not enough money"] as const : STATUS[status];
  return <Stamp tone={tone}>{text}</Stamp>;
}

const KIND: Record<Row["kind"], [Tone, string]> = { auto: ["ink", "By itself"], approved: ["good", "You said yes"], sending: ["ink", "On its way"], failed: ["bad", "Did not go through"], deposit: ["dull", "Top-up"], change: ["dull", "Your change"] };
export function KindStamp({ row }: { row: Row }) {
  const [tone, text] = row.answer === "no" ? ["bad", "You said no"] as const : row.answer ? ["good", "You said yes"] as const : KIND[row.kind];
  return <Stamp tone={tone}>{text}</Stamp>;
}

/** The top of a page: what it is, how things stand, and what you can do here. */
export const Title = ({ text, children, actions }: { text: string; children: ReactNode; actions?: ReactNode }) => (
  <header className="title">
    <h1>{text}</h1>
    <p>{children}</p>
    {actions && <div className="actions">{actions}</div>}
  </header>
);

/** One sheet of paper with a heading. */
export const Sheet = ({ title, note, aside, className = "", children }: { title?: ReactNode; note?: ReactNode; aside?: ReactNode; className?: string; children: ReactNode }) => (
  <section className={`sheet ${className}`}>
    {title && <div className="sheet-head"><h2>{title}</h2>{aside}{note && <p>{note}</p>}</div>}
    {children}
  </section>
);

/** One of a few. */
export const Pick = <T extends string>({ label, options, value, onPick }: { label: string; options: readonly (readonly [T, string])[]; value: T; onPick: (v: T) => void }) => (
  <div className="pick" role="group" aria-label={label}>{options.map(([id, text]) => <button key={id} type="button" aria-pressed={id === value} onClick={() => onPick(id)}>{text}</button>)}</div>
);

/** A line that opens to show more. */
export function Fold({ open, onToggle, head, className = "", children }: { open: boolean; onToggle: () => void; head: ReactNode; className?: string; children: ReactNode }) {
  const id = useId();
  return (
    <li className={`fold ${open ? "open" : ""} ${className}`}>
      <button type="button" className="fold-head" aria-expanded={open} aria-controls={id} onClick={onToggle}>{head}<Sign of="fold" /></button>
      <div id={id} className="fold-body" hidden={!open}>{open && children}</div>
    </li>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [now, setNow] = useState(label);
  useEffect(() => {
    if (now === label) return;
    const back = setTimeout(() => setNow(label), 2000);
    return () => clearTimeout(back);
  }, [now, label]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNow("Copied");
    } catch {
      setNow("Select it and copy");
    }
  };
  return <button type="button" className="slim" onClick={() => void copy()}><Sign of={now === "Copied" ? "tick" : "copies"} size={14} /><span aria-live="polite">{now}</span></button>;
}

export const OnChain = ({ path }: { path: string }) => <a className="away" href={`https://bscscan.com/${path}`} target="_blank" rel="noreferrer">BscScan<Sign of="out" size={13} /></a>;

/** A form or a question on top of the page. */
export function Over({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => void (box.current!.open || box.current!.showModal()), []);
  return (
    <dialog ref={box} aria-label={title} onClose={onClose}>
      <header><h2>{title}</h2><button type="button" className="bare" aria-label="Close" onClick={() => box.current!.close()}><Sign of="cross" size={18} /></button></header>
      {children}
    </dialog>
  );
}

/** A question before something that cannot be taken back. */
export const Sure = ({ title, yes, onYes, onClose, children }: { title: string; yes: string; onYes: () => void; onClose: () => void; children: ReactNode }) => (
  <Over title={title} onClose={onClose}>
    <p>{children}</p>
    <footer><button type="button" onClick={onClose}>Keep it</button><button type="button" className="risk" onClick={() => { onYes(); onClose(); }}>{yes}</button></footer>
  </Over>
);

/** A number with what it counts printed beside it. */
export const Amount = ({ id, value, unit, onType, label, ...more }: { id: string; value: string; unit: string; onType: (v: string) => void; label?: string; autoFocus?: boolean; placeholder?: string }) => (
  <span className="amount"><input id={id} inputMode="decimal" autoComplete="off" required value={value} onChange={(e) => onType(e.target.value)} {...(label ? { "aria-label": label } : {})} {...more} /><i>{unit}</i></span>
);

export function NewAmount({ who, was, token, onSave, onClose }: { who: string; was: bigint; token: string; onSave: (amount: string) => Promise<unknown>; onClose: () => void }) {
  const [value, setValue] = useState(plain(was));
  const save = async () => void ((await onSave(value)) && onClose());
  return (
    <Over title={`What to pay ${who}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>It is {exact(was)} {token} now. Scrip asks for your yes again before it pays the new amount.</p>
        <label className="ask-for"><span>New amount</span><Amount id="new-amount" value={value} unit={token} onType={setValue} autoFocus /></label>
        <footer><button type="button" onClick={onClose}>Leave it</button><button className="main">Save amount</button></footer>
      </form>
    </Over>
  );
}
