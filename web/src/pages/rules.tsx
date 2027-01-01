import { useState } from "react";
import { Alerts } from "../alerts.tsx";
import { Pause, Play } from "../icons.tsx";
import { capital, count, cut, Head, Pill, plain, useDesk } from "../parts.tsx";

const LIMITS = [
  { id: "perPayment", name: "One payment", hint: "Anything above asks you", unit: "USD" },
  { id: "perDay", name: "Any 24 hours", hint: "The most Scrip pays without asking", unit: "USD" },
  { id: "maxFee", name: "Highest fee", hint: "For one private transfer", unit: "USD" },
  { id: "roundTo", name: "Move money in steps of", hint: "Round amounts hide the real total", unit: "USD" },
  { id: "leadDays", name: "Move money ahead", hint: "So a top-up does not point to a payday", unit: "days" },
] as const;

export function Rules() {
  const { view: v, act, busy, editPayee } = useDesk();
  const now = { perPayment: plain(v.limits.perPayment), perDay: plain(v.limits.perDay), maxFee: plain(v.limits.maxFee), roundTo: plain(v.limits.roundTo), leadDays: String(v.limits.leadDays), sendFrom: String(v.limits.sendFrom), sendTo: String(v.limits.sendTo) };
  // Only what was typed is kept here, so a refresh never overwrites it.
  const [typed, setTyped] = useState<Partial<typeof now>>({});
  const form = { ...now, ...typed };
  const changed = (Object.keys(now) as (keyof typeof now)[]).some((k) => form[k] !== now[k]);
  const set = (k: keyof typeof now) => (e: { target: { value: string } }) => setTyped({ ...typed, [k]: e.target.value });
  const save = async () => {
    const { leadDays, sendFrom, sendTo, ...sums } = form;
    if (await act({ do: "limits", ...sums, leadDays: Number(leadDays || "x"), sendFrom: Number(sendFrom), sendTo: Number(sendTo) }, "Limits saved")) setTyped({});
  };
  const hour = (n: number) => `${String(n).padStart(2, "0")}:00`;
  return (
    <>
      <Head title="Rules" sub="Scrip pays inside these without asking. Only you can change them." />
      <div className="rules">
        <form className="card pad" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <h2>Spending limits</h2>
          <p className="sub">USDC and USDT both count as dollars</p>
          <div className="limits">
            {LIMITS.map((l) => (
              <label key={l.id}><span><b>{l.name}</b><small>{l.hint}</small></span><span className="unit"><input id={l.id} inputMode="decimal" value={form[l.id]} onChange={set(l.id)} required /><i>{l.unit}</i></span></label>
            ))}
            <div><span><b>Sending hours</b><small>UTC. The exact time differs each day</small></span>
              <span className="hours">
                <select id="from" aria-label="From" value={form.sendFrom} onChange={set("sendFrom")}>{Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{hour(i)}</option>)}</select>
                to
                <select id="to" aria-label="To" value={form.sendTo} onChange={set("sendTo")}>{Array.from({ length: 24 }, (_, i) => <option key={i + 1} value={i + 1}>{hour(i + 1)}</option>)}</select>
              </span>
            </div>
          </div>
          {changed && <div className="dialog-foot"><button type="button" className="btn" onClick={() => setTyped({})}>Undo</button><button className="btn primary" disabled={busy}>Save limits</button></div>}
        </form>

        <section className="card pad">
          <div className="card-head"><div><h2>Payees</h2><p className="sub">{count(v.payees.length, "person or company", "people and companies")}</p></div><button className="btn" onClick={() => editPayee()}>Add payee</button></div>
          <ul className="payees">{v.payees.map((p) => (
            <li key={p.id}>
              <button onClick={() => editPayee(p.id)}><b>{p.name}</b><span className="mono">{cut(p.address, 8, 6)}</span></button>
              <span className="quiet-t">{p.paid ? `paid ${count(p.paid, "time")}` : "never paid"}</span>
              {p.blocked ? <Pill tone="bad">Blocked</Pill> : <Pill tone="teal">Allowed</Pill>}
            </li>
          ))}</ul>
          {!v.payees.length && <p className="empty">Nobody yet. Ask the person you want to pay for their AnomaPay Pay Address.</p>}
        </section>
      </div>
      <Alerts />
      <section className="dark">
        <div>
          <h2>What Scrip can and cannot do</h2>
          <p>It can pay approved payments from its private balance, and top that up from your allowance, never past the limit in the contract. It cannot change these rules, raise its allowance, or pay someone you did not approve.</p>
          <p className="mono">{capital(v.addresses.contract ? "the contract enforces the allowance; the limits above are Scrip's own" : "no allowance contract yet: Scrip uses only what is in its own wallet")}</p>
        </div>
        <button className="btn dark-btn" disabled={busy} onClick={() => act({ do: "pause", paused: !v.agent.paused }, v.agent.paused ? "Payments resumed" : "All payments are paused")}>{v.agent.paused ? <Play size={14} /> : <Pause size={14} />}{v.agent.paused ? "Resume payments" : "Pause all payments"}</button>
      </section>
    </>
  );
}
