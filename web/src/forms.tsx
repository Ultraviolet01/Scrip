// The two forms: a new payment, and a payee.

import { useState } from "react";
import { addDays, isPayAddress, toDay } from "@scrip/core";
import { madeUpAddress } from "./model/demo.ts";
import { Dialog, useDesk } from "./parts.tsx";

const REPEATS = [["once", "Once"], ["weekly", "Every week"], ["biweekly", "Every 2 weeks"], ["monthly", "Every month"], ["yearly", "Every year"]] as const;

function AddressField({ name, value, onChange }: { name: string; value: string; onChange: (v: string) => void }) {
  const { demo } = useDesk();
  const bad = value.trim() !== "" && !isPayAddress(value.trim());
  return (
    <label className="field">
      <span>Pay Address</span>
      <textarea id="address" className="mono" rows={3} value={value} onChange={(e) => onChange(e.target.value)} required spellCheck={false} aria-invalid={bad} />
      <small className={bad ? "bad-t" : ""}>{bad ? "This is not a complete Pay Address. Copy it again from them." : "They find it in their AnomaPay app, under receive."}</small>
      {demo && !value && <button type="button" className="btn sm" onClick={() => onChange(madeUpAddress(name || "someone"))}>Use a made-up address</button>}
    </label>
  );
}

export function NewPayment({ payeeId, onClose, onAdded }: { payeeId?: string; onClose: () => void; onAdded: (id: string) => void }) {
  const { view: v, act, busy } = useDesk();
  const today = toDay(v.now);
  const people = v.payees.filter((p) => !p.blocked);
  const [f, setF] = useState({ payee: payeeId ?? people[0]?.id ?? "", name: "", address: "", label: "", amount: "", token: v.token as string, repeat: "monthly", start: addDays(today, 1), end: "never", on: "", after: "12", memo: "", critical: false });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const isNew = f.payee === "";
  const save = async () => {
    const end = f.repeat === "once" || f.end === "never" ? {} : { end: f.end === "on" ? { on: f.on } : { after: Number(f.after || "x") } };
    const id = await act({ do: "add", payee: isNew ? { name: f.name, address: f.address.trim() } : f.payee, label: f.label, amount: f.amount, token: f.token, repeat: f.repeat, start: f.start, critical: f.critical, ...(f.memo.trim() ? { memo: f.memo } : {}), ...end });
    if (typeof id === "string") onAdded(id);
  };
  return (
    <Dialog title="New payment" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="field"><span>Who</span><select id="payee" value={f.payee} onChange={set("payee")}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="">Someone new</option></select></label>
        {isNew && (
          <div className="inset">
            <label className="field"><span>Name</span><input id="name" value={f.name} onChange={set("name")} maxLength={80} required /></label>
            <AddressField name={f.name} value={f.address} onChange={(address) => setF({ ...f, address })} />
          </div>
        )}
        <label className="field"><span>What for</span><input id="label" value={f.label} onChange={set("label")} maxLength={80} required placeholder="January design work" /></label>
        <div className="two">
          <label className="field"><span>Amount</span><input id="amount" inputMode="decimal" value={f.amount} onChange={set("amount")} required placeholder="0.00" /></label>
          <label className="field"><span>In</span><select id="token" value={f.token} onChange={set("token")}><option>USDC</option><option>USDT</option></select></label>
        </div>
        <div className="two">
          <label className="field"><span>How often</span><select id="repeat" value={f.repeat} onChange={set("repeat")}>{REPEATS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label className="field"><span>{f.repeat === "once" ? "On" : "First date"}</span><input id="start" type="date" min={today} value={f.start} onChange={set("start")} required /></label>
        </div>
        {f.repeat !== "once" && (
          <div className="two">
            <label className="field"><span>Ends</span><select id="end" value={f.end} onChange={set("end")}><option value="never">Never</option><option value="on">On a date</option><option value="after">After some payments</option></select></label>
            {f.end === "on" && <label className="field"><span>Last date</span><input id="on" type="date" min={f.start} value={f.on} onChange={set("on")} required /></label>}
            {f.end === "after" && <label className="field"><span>Payments</span><input id="after" inputMode="numeric" pattern="[0-9]{1,3}" value={f.after} onChange={set("after")} required /></label>}
          </div>
        )}
        <label className="tick"><input id="critical" type="checkbox" checked={f.critical} onChange={(e) => setF({ ...f, critical: e.target.checked })} />Pay this before the others when money is short</label>
        <details><summary>Add the text of an invoice</summary><label className="field"><textarea id="memo" rows={3} maxLength={4000} aria-label="Invoice text" value={f.memo} onChange={set("memo")} /><small>Scrip checks it for common scams.</small></label></details>
        <div className="dialog-foot"><p>Nothing is paid until you approve it.</p><button className="btn primary" disabled={busy}>Add and review</button></div>
      </form>
    </Dialog>
  );
}

export function PayeeForm({ id, onClose }: { id?: string; onClose: () => void }) {
  const { view: v, act, busy } = useDesk();
  const old = v.payees.find((p) => p.id === id);
  const [name, setName] = useState(old?.name ?? ""), [address, setAddress] = useState(old?.address ?? "");
  const moved = old && old.address !== address.trim();
  const save = async () => {
    if (await act({ do: "payee", ...(old ? { id: old.id } : {}), name, address: address.trim() }, old ? "Payee saved" : `${name.trim()} is on your list`)) onClose();
  };
  return (
    <Dialog title={old ? old.name : "Add payee"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="field"><span>Name</span><input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></label>
        <AddressField name={name} value={address} onChange={setAddress} />
        {moved && <p className="warning">A changed address is the most common payment scam. Call them on a number you already have before you save. Every payment to them will need your approval again.</p>}
        <div className="dialog-foot">
          {old && <button type="button" className={old.blocked ? "btn" : "btn danger"} disabled={busy} onClick={async () => { if (await act({ do: "block", id: old.id, blocked: !old.blocked }, old.blocked ? `${old.name} can be paid again` : `${old.name} is blocked`)) onClose(); }}>{old.blocked ? "Unblock" : "Block"}</button>}
          <button className="btn primary" disabled={busy || (old && !moved && name.trim() === old.name)}>{old ? "Save" : "Add payee"}</button>
        </div>
      </form>
    </Dialog>
  );
}
