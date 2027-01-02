// The two forms: a new payment, and a payee.

import { useState } from "react";
import { addDays, combine, fillIn, isPayAddress, readInvoice, toDay, type Draft, type Filled } from "@scrip/core";
import { Sign } from "./icons.tsx";
import { openInvoice, type Opened } from "./invoice.ts";
import { madeUpAddress } from "./model/demo.ts";
import { MAX_TEXT } from "./model/read.ts";
import { sampleInvoice } from "./model/sample.ts";
import { Over, useDesk } from "./parts.tsx";

const REPEATS = [["once", "Once"], ["weekly", "Every week"], ["biweekly", "Every 2 weeks"], ["monthly", "Every month"], ["yearly", "Every year"]] as const;

function AddressField({ name, value, onChange }: { name: string; value: string; onChange: (v: string) => void }) {
  const { demo } = useDesk();
  const bad = value.trim() !== "" && !isPayAddress(value.trim());
  return (
    <label className="ask-for">
      <span>Pay Address</span>
      <textarea id="address" className="code" rows={3} value={value} onChange={(e) => onChange(e.target.value)} required spellCheck={false} aria-invalid={bad} />
      <small className={bad ? "is-wrong" : ""}>{bad ? "This is not a complete Pay Address. Copy it again from them." : "They find it in their AnomaPay app, under receive."}</small>
      {demo && !value && <button type="button" className="slim" onClick={() => onChange(madeUpAddress(name || "someone"))}>Use a made-up address</button>}
    </label>
  );
}

interface Reading { invoice: Opened; filled: Filled; by: "Scrip" | "Claude" }

/** Fills in the form from a file. It is read in this browser; Claude reads it only after a click. */
function FromInvoice({ onFilled }: { onFilled: (f: Filled, text: string) => void }) {
  const { view: v, demo, read } = useDesk();
  const today = toDay(v.now);
  const [now, setNow] = useState<Reading | null>(null);
  const [doing, setDoing] = useState<"" | "Opening it" | "Claude is reading it">("");
  const [problem, setProblem] = useState("");

  const unread = now && !now.invoice.text && now.by === "Scrip";
  const use = (invoice: Opened, draft: Draft, by: Reading["by"]) => {
    const filled = fillIn(draft, invoice.text, v.payees, today);
    setNow({ invoice, filled, by });
    // A picture says nothing yet: what was typed stays, and what an earlier file filled in goes.
    if (invoice.text || by === "Claude") onFilled(filled, invoice.text);
    else if (now && !unread) onFilled({ repeat: "once", notes: [] }, "");
  };
  const attempt = async (what: typeof doing, job: () => Promise<void>) => {
    setDoing(what);
    setProblem("");
    try {
      await job();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setDoing("");
    }
  };
  const open = (file: File | undefined) => file && attempt("Opening it", async () => {
    const invoice = await openInvoice(file);
    use(invoice, readInvoice(invoice.text), "Scrip");
  });
  const claude = () => now && attempt("Claude is reading it", async () => {
    use(now.invoice, combine(readInvoice(now.invoice.text), await read!(await now.invoice.forClaude())), "Claude");
  });

  const gaps = now && now.by === "Scrip" && (unread || !now.filled.amount || !now.filled.start || !(now.filled.payeeId || now.filled.name));
  const notes = !now || unread ? [] : [...now.filled.notes].sort((a, b) => Number(b.serious) - Number(a.serious));
  return (
    <div className="invoice" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void open(e.dataTransfer.files[0]); }}>
      <div className="invoice-top">
        <div>
          <b>{now ? now.invoice.name : "Have an invoice?"}</b>
          <small role="status">{doing || (!now ? "Scrip fills in this form from it" : unread ? "A picture, not read yet" : `Filled in by ${now.by}. Check it against the invoice.`)}</small>
        </div>
        <label className={`button slim ${doing ? "off" : ""}`}>{now ? "Another" : "Choose a file"}<input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt" disabled={Boolean(doing)} onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </div>
      {demo && !now && (
        <p className="samples">Or try <button type="button" onClick={() => void open(new File([sampleInvoice("ordinary", today)], "mei-tanaka.pdf"))}>an ordinary one</button> or <button type="button" onClick={() => void open(new File([sampleInvoice("trick", today)], "northwind-hosting.pdf"))}>one with a trick</button></p>
      )}
      {!now && <small className="sealed"><Sign of="sealed" size={14} />Read in your browser. No other company sees it.</small>}
      {problem && <p className="caution is-bad" role="alert">{problem}</p>}
      {now?.invoice.partly && <p className="caution is-bad">{now.invoice.partly}</p>}
      {notes.length > 0 && <ul>{notes.map((n) => <li key={n.text} className={n.serious ? "is-bad" : ""}>{n.text}</li>)}</ul>}
      {gaps && (read && v.claude ? (
        <div className="offer">
          <p>{unread ? "Scrip reads only text by itself. Claude, an AI, can read pictures." : "Scrip could not find everything. Claude, an AI, may."} This sends {now.invoice.text ? "the invoice's text, without the Pay Address," : "the picture"} to its maker, Anthropic, which normally keeps it for up to 30 days.</p>
          <button type="button" className="slim" disabled={Boolean(doing)} onClick={() => void claude()}>Send it to Claude</button>
        </div>
      ) : unread && <p>{demo ? "This is a picture. Scrip reads only text by itself. In your own Scrip, you can have Claude read it." : "This is a picture, and Scrip reads only text by itself. Fill in the form by hand, or set up Claude as the README explains."}</p>)}
    </div>
  );
}

export function NewPayment({ payeeId, onClose, onAdded }: { payeeId?: string; onClose: () => void; onAdded: (id: string) => void }) {
  const { view: v, act, busy } = useDesk();
  const today = toDay(v.now);
  const people = v.payees.filter((p) => !p.blocked);
  const [f, setF] = useState({ payee: payeeId ?? people[0]?.id ?? "", name: "", address: "", label: "", amount: "", token: v.token as string, repeat: "monthly", start: addDays(today, 1), end: "never", on: "", after: "12", memo: "", critical: false });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const isNew = f.payee === "";
  const fill = (x: Filled, memo: string) => setF((old) => ({
    ...old, memo, payee: x.payeeId ?? "", name: x.name ?? "", address: x.address ?? "", label: x.label ?? "", amount: x.amount ?? "", token: x.token ?? old.token, repeat: x.repeat, start: x.start ?? addDays(today, 1), end: "never",
  }));
  const save = async () => {
    const end = f.repeat === "once" || f.end === "never" ? {} : { end: f.end === "on" ? { on: f.on } : { after: Number(f.after || "x") } };
    const id = await act({ do: "add", payee: isNew ? { name: f.name, address: f.address.trim() } : f.payee, label: f.label, amount: f.amount, token: f.token, repeat: f.repeat, start: f.start, critical: f.critical, ...(f.memo.trim() ? { memo: f.memo } : {}), ...end });
    if (typeof id === "string") onAdded(id);
  };
  return (
    <Over title="New payment" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!payeeId && <FromInvoice onFilled={fill} />}
        <label className="ask-for"><span>Who</span><select id="payee" value={f.payee} onChange={set("payee")}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="">Someone new</option></select></label>
        {isNew && (
          <div className="inset">
            <label className="ask-for"><span>Name</span><input id="name" value={f.name} onChange={set("name")} maxLength={80} required /></label>
            <AddressField name={f.name} value={f.address} onChange={(address) => setF({ ...f, address })} />
          </div>
        )}
        <label className="ask-for"><span>What for</span><input id="label" value={f.label} onChange={set("label")} maxLength={80} required placeholder="January design work" /></label>
        <div className="pair">
          <label className="ask-for"><span>Amount</span><input id="amount" inputMode="decimal" value={f.amount} onChange={set("amount")} required placeholder="0.00" /></label>
          <label className="ask-for"><span>In</span><select id="token" value={f.token} onChange={set("token")}><option>USDC</option><option>USDT</option></select></label>
        </div>
        <div className="pair">
          <label className="ask-for"><span>How often</span><select id="repeat" value={f.repeat} onChange={set("repeat")}>{REPEATS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label className="ask-for"><span>{f.repeat === "once" ? "On" : "First date"}</span><input id="start" type="date" min={today} value={f.start} onChange={set("start")} required /></label>
        </div>
        {f.repeat !== "once" && (
          <div className="pair">
            <label className="ask-for"><span>Ends</span><select id="end" value={f.end} onChange={set("end")}><option value="never">Never</option><option value="on">On a date</option><option value="after">After some payments</option></select></label>
            {f.end === "on" && <label className="ask-for"><span>Last date</span><input id="on" type="date" min={f.start} value={f.on} onChange={set("on")} required /></label>}
            {f.end === "after" && <label className="ask-for"><span>Payments</span><input id="after" inputMode="numeric" pattern="[0-9]{1,3}" value={f.after} onChange={set("after")} required /></label>}
          </div>
        )}
        <label className="box"><input id="critical" type="checkbox" checked={f.critical} onChange={(e) => setF({ ...f, critical: e.target.checked })} />Pay this before the others when money is short</label>
        <details><summary>{f.memo ? "The invoice's text" : "Paste a bill as text"}</summary><label className="ask-for"><textarea id="memo" rows={5} maxLength={MAX_TEXT} aria-label="Invoice text" value={f.memo} onChange={set("memo")} /><small>Scrip checks it for common scams.</small></label>{f.memo.trim() && <button type="button" className="slim" onClick={() => fill(fillIn(readInvoice(f.memo), f.memo, v.payees, today), f.memo)}>Fill in the form from this text</button>}</details>
        <footer><p>Nothing is paid until you say yes to it.</p><button className="main" disabled={busy}>Add and look at it</button></footer>
      </form>
    </Over>
  );
}

export function PayeeForm({ id, onClose }: { id?: string; onClose: () => void }) {
  const { view: v, act, busy } = useDesk();
  const old = v.payees.find((p) => p.id === id);
  const [name, setName] = useState(old?.name ?? ""), [address, setAddress] = useState(old?.address ?? "");
  const moved = old && old.address !== address.trim();
  const save = async () => {
    if (await act({ do: "payee", ...(old ? { id: old.id } : {}), name, address: address.trim() }, old ? "Saved" : `${name.trim()} is on your list`)) onClose();
  };
  return (
    <Over title={old ? old.name : "Add a person or company"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="ask-for"><span>Name</span><input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></label>
        <AddressField name={name} value={address} onChange={setAddress} />
        {moved && <p className="caution is-bad">A changed address is the most common payment scam. Call them on a number you already have before you save. Every payment to them will need your yes again.</p>}
        <footer>
          {old && <button type="button" className={old.blocked ? "" : "risk"} disabled={busy} onClick={async () => { if (await act({ do: "block", id: old.id, blocked: !old.blocked }, old.blocked ? `${old.name} can be paid again` : `${old.name} is blocked`)) onClose(); }}>{old.blocked ? "Unblock" : "Block"}</button>}
          <button className="main" disabled={busy || (old && !moved && name.trim() === old.name)}>{old ? "Save" : "Add to my list"}</button>
        </footer>
      </form>
    </Over>
  );
}
