// Small pieces every page uses.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { formatUnits } from "viem";
import { Check, Copy, Search as Glass, X } from "./icons.tsx";
import type { Action } from "./model/act.ts";
import type { Row, Status, View } from "./model/view.ts";
import { go } from "./router.ts";
import type { Source } from "./source.ts";

export interface Desk {
  view: View;
  demo: boolean;
  /** "/demo" or "/app". */
  base: string;
  /** True while a change is being saved. */
  busy: boolean;
  /** Saves one change. Resolves to false when it was refused; the reason is shown. */
  act: (a: Action, done?: string) => Promise<string | boolean>;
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

const show = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", o);
const DAY = show({ day: "numeric", month: "short", timeZone: "UTC" }), LONG = show({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }), WHEN = show({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** Payment dates are calendar days in UTC. */
export const day = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));
export const longDay = (ms: number) => LONG.format(ms);
/** A moment, in the reader's own time zone. */
export const when = (ms: number) => WHEN.format(ms);
export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return s < 86_400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} days ago`;
}
export const cut = (s: string, head = 6, tail = 4) => (s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`);
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "first payment" as the start of a line. */
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Money({ n, token, className = "big", full = false }: { n: bigint | undefined; token: string; className?: string; full?: boolean }) {
  return (
    <div className={`serif num ${className}`}>
      {n === undefined ? "?" : full ? exact(n) : amount(n)}
      <small>{token}</small>
    </div>
  );
}

export type Tone = "teal" | "good" | "warn" | "bad" | "quiet";
export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`pill ${tone}`}>{children}</span>;

const STATUS: Record<Status, [Tone, string]> = {
  auto: ["teal", "Automatic"], approved: ["good", "Approved"], approval: ["warn", "Needs approval"], asks: ["warn", "Will ask you"], paused: ["quiet", "Paused"], blocked: ["bad", "Blocked"], waiting: ["quiet", "Waiting"], late: ["warn", "Late"], sending: ["teal", "On its way"],
};
export const StatusPill = ({ status, short }: { status: Status; short?: boolean }) => (short ? <Pill tone="bad">Not covered</Pill> : <Pill tone={STATUS[status][0]}>{STATUS[status][1]}</Pill>);

const KIND: Record<Row["kind"], [Tone, string]> = { auto: ["teal", "Automatic"], approved: ["good", "Approved"], sending: ["teal", "On its way"], failed: ["bad", "Failed"], deposit: ["quiet", "Top-up"], change: ["quiet", "Your change"] };
export const KindPill = ({ row }: { row: Row }) => (row.answer === "no" ? <Pill tone="bad">Turned down</Pill> : row.answer ? <Pill tone="good">Approved</Pill> : <Pill tone={KIND[row.kind][0]}>{KIND[row.kind][1]}</Pill>);

export function Head({ title, sub, children }: { title: string; sub: ReactNode; children?: ReactNode }) {
  return (
    <header className="head">
      <div>
        <h1 className="serif">{title}</h1>
        <p className="sub">{sub}</p>
      </div>
      {children && <div className="tools">{children}</div>}
    </header>
  );
}

/** Finds payees, payments and transaction ids, on the Activity page. */
export function Search({ value = "", onChange }: { value?: string; onChange?: (q: string) => void }) {
  const { base } = useDesk();
  const [own, setOwn] = useState(value);
  return (
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (!onChange) go(`${base}/activity?q=${encodeURIComponent(own)}`); }}>
      <Glass size={16} />
      <input type="search" aria-label="Search payees and transactions" placeholder="Search payees, tx hashes" value={own} onChange={(e) => { setOwn(e.target.value); onChange?.(e.target.value); }} />
    </form>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"" | "done" | "failed">("");
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => setState(""), 2000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button type="button" className="btn sm" onClick={() => navigator.clipboard.writeText(text).then(() => setState("done"), () => setState("failed"))}>
      {state === "done" ? <Check size={14} /> : <Copy size={14} />}
      <span aria-live="polite">{state === "done" ? "Copied" : state ? "Select it and copy" : label}</span>
    </button>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="dialog" aria-label={title} onClose={onClose}>
      <div className="dialog-top">
        <h2 className="serif">{title}</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => ref.current!.close()}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

/** A yes-or-no question before something that cannot be taken back. */
export function Confirm({ title, text, yes, onYes, onClose }: { title: string; text: string; yes: string; onYes: () => void; onClose: () => void }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="lead">{text}</p>
      <div className="dialog-foot">
        <button type="button" className="btn" onClick={onClose}>Keep it</button>
        <button type="button" className="btn danger" onClick={() => { onYes(); onClose(); }}>{yes}</button>
      </div>
    </Dialog>
  );
}

export function AmountDialog({ title, was, token, onSave, onClose }: { title: string; was: bigint; token: string; onSave: (amount: string) => Promise<unknown>; onClose: () => void }) {
  const [value, setValue] = useState(plain(was));
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await onSave(value)) onClose(); }}>
        <p className="lead">The new amount needs your approval before it is paid.</p>
        <label className="field">
          <span>Amount</span>
          <span className="unit">
            <input id="new-amount" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required autoFocus />
            <i>{token}</i>
          </span>
        </label>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save amount</button>
        </div>
      </form>
    </Dialog>
  );
}
