import { useState } from "react";
import { addDays } from "@scrip/core";
import type { Payment } from "../model/view.ts";
import { AmountDialog, Confirm, count, day, exact, Head, Money, Pill, StatusPill, type Tone, useDesk } from "../parts.tsx";
import { go } from "../router.ts";

const STATE: Record<Payment["state"], [Tone, string]> = { active: ["teal", "Active"], approval: ["warn", "Needs approval"], paused: ["quiet", "Paused"], blocked: ["bad", "Payee blocked"], done: ["good", "Finished"], cancelled: ["quiet", "Cancelled"] };
const over = (p: Payment) => p.state === "done" || p.state === "cancelled";

export function Payments({ selected }: { selected: string | null }) {
  const { view: v, base, newPayment } = useDesk();
  const [old, setOld] = useState(false);
  const active = v.payments.filter((p) => !over(p)), ended = v.payments.filter(over);
  const shown = [...(old ? ended : active)].sort((a, b) => (a.next?.due ?? a.start).localeCompare(b.next?.due ?? b.start));
  const p = shown.find((x) => x.id === selected) ?? shown[0];
  return (
    <>
      <Head title="Payments" sub="Everyone you pay, once or on repeat"><button className="btn primary" onClick={() => newPayment()}>New payment</button></Head>
      <div className="split">
        <section className="card list">
          <div className="seg" role="group" aria-label="Which payments">
            <button className={old ? "" : "on"} aria-pressed={!old} onClick={() => setOld(false)}>Active ({active.length})</button>
            <button className={old ? "on" : ""} aria-pressed={old} onClick={() => setOld(true)}>Ended ({ended.length})</button>
          </div>
          {shown.map((x) => (
            <button key={x.id} className={`item ${x === p ? "on" : ""}`} aria-pressed={x === p} onClick={() => go(`${base}/payments?p=${encodeURIComponent(x.id)}`)}>
              <span className="item-row"><b>{x.who}</b><span className="num nowrap">{exact(x.amount)} {x.token}</span></span>
              <span className="small">{x.label}</span>
              <span className="item-row"><Pill tone={STATE[x.state][0]}>{STATE[x.state][1]}</Pill><small>{x.next ? `next ${day(x.next.due)}` : count(x.paid, "payment") + " made"}</small></span>
            </button>
          ))}
          {!shown.length && <p className="empty">{old ? "Nothing has ended yet." : "No payments yet. Add one to get started."}</p>}
        </section>
        {p ? <Detail key={p.id} p={p} /> : <section className="card pad blank"><h2>Pay someone</h2><p>Add who to pay, how much and how often. You approve it once, and Scrip pays it on time.</p><button className="btn primary" onClick={() => newPayment()}>New payment</button></section>}
      </div>
    </>
  );
}

function Detail({ p }: { p: Payment }) {
  const { view: v, act, base, busy } = useDesk();
  const [open, setOpen] = useState<"" | "amount" | "cancel">("");
  const coming = v.upcoming.filter((u) => u.scheduleId === p.id);
  const until = day(addDays(new Date(v.now).toISOString().slice(0, 10), 14));
  const ended = over(p);
  return (
    <section className="card pad detail">
      <div className="detail-top"><Pill tone={STATE[p.state][0]}>{STATE[p.state][1]}</Pill><small>{p.label}</small></div>
      <h2 className="name">{p.who}</h2>
      <Money full n={p.amount} token={p.token} className="huge" />
      <dl className="facts">
        <div><dt>How often</dt><dd>{p.rhythm}</dd></div>
        <div><dt>First date</dt><dd>{day(p.start)}</dd></div>
        <div><dt>Next date</dt><dd>{p.next ? day(p.next.due) : "None"}</dd></div>
        <div><dt>Paid so far</dt><dd>{count(p.paid, "time")}</dd></div>
        {p.critical && <div><dt>When money is short</dt><dd>Paid before the others</dd></div>}
      </dl>
      {p.state === "approval" && <div className="callout"><div><b>This waits for your approval</b><span>Scrip pays nothing here until you approve it.</span></div><button className="btn primary" onClick={() => go(`${base}/approvals?item=${encodeURIComponent(p.id)}`)}>Review</button></div>}
      {!ended && (
        <>
          <h3 className="sec-title">Dates until {until}</h3>
          {coming.length ? (
            <ul className="rows">{coming.map((u) => (
              <li key={u.ref}><span>{day(u.due)}</span><StatusPill status={u.status} short={u.short} />{u.status !== "sending" && <button className="btn text" disabled={busy} onClick={() => act({ do: "skip", id: p.id, ref: u.ref }, `Skipped ${day(u.due)}`)}>Skip this one</button>}</li>
            ))}</ul>
          ) : <p className="body">No dates in the next two weeks.</p>}
          <div className="detail-foot">
            <p>To change the dates, cancel this and add a new payment. That way no date can be paid twice.</p>
            <div className="buttons">
              <button className="btn danger" disabled={busy} onClick={() => setOpen("cancel")}>Cancel payment</button>
              <button className="btn" disabled={busy} onClick={() => setOpen("amount")}>Change amount</button>
              <button className="btn" disabled={busy} onClick={() => act({ do: "pause", id: p.id, paused: p.state !== "paused" }, p.state === "paused" ? "Resumed" : "Paused")}>{p.state === "paused" ? "Resume" : "Pause"}</button>
            </div>
          </div>
        </>
      )}
      {open === "amount" && <AmountDialog title={`Amount for ${p.who}`} was={p.amount} token={p.token} onClose={() => setOpen("")} onSave={(amount) => act({ do: "amount", id: p.id, amount }, "Amount changed. It needs your approval.")} />}
      {open === "cancel" && <Confirm title="Cancel this payment?" text={`Scrip will not pay ${p.who} for "${p.label}" again. This cannot be undone, but you can add a new payment. Anything already on its way still arrives.`} yes="Cancel payment" onYes={() => void act({ do: "cancel", id: p.id }, "Cancelled")} onClose={() => setOpen("")} />}
    </section>
  );
}
