import { useState } from "react";
import type { Payment } from "../model/view.ts";
import { count, cut, day, exact, Fold, NewAmount, Pick, Sheet, Stamp, StatusStamp, Sure, Title, type Tone, useDesk } from "../parts.tsx";
import { go } from "../router.ts";

const STATE: Record<Payment["state"], [Tone, string]> = { active: ["ink", "Runs by itself"], approval: ["ask", "Needs your yes"], paused: ["dull", "Paused"], blocked: ["bad", "Person blocked"], done: ["good", "Finished"], cancelled: ["dull", "Cancelled"] };
const ended = (p: Payment) => p.state === "done" || p.state === "cancelled";

type Tab = "now" | "ended" | "people";

export function Payments({ selected, tab }: { selected: string | null; tab: string | null }) {
  const { view: v, base, newPayment, editPayee } = useDesk();
  const show: Tab = tab === "ended" || tab === "people" ? tab : "now";
  const past = v.payments.filter(ended), list = show === "ended" ? past : v.payments.filter((p) => !ended(p));
  const at = (query: string) => `${base}/payments${query}`;
  const here = show === "now" ? "?" : `?show=${show}&`;
  return (
    <>
      <Title text="Payments" actions={<><button className="main" onClick={() => newPayment()}>New payment</button><button onClick={() => editPayee()}>Add a person</button></>}>Who you pay, how much and how often.</Title>
      <Pick<Tab> label="Show" value={show} onPick={(t) => go(at(t === "now" ? "" : `?show=${t}`))} options={[["now", `Running (${v.payments.length - past.length})`], ["ended", `Ended (${past.length})`], ["people", `People (${v.payees.length})`]]} />
      {show === "people" ? <People /> : list.length ? (
        <ul className="folds">{[...list].sort((a, b) => (a.next?.due ?? a.start).localeCompare(b.next?.due ?? b.start)).map((p) => (
          <Fold key={p.id} open={p.id === selected} onToggle={() => go(at(p.id === selected ? here.slice(0, -1) : `${here}p=${encodeURIComponent(p.id)}`))}
            head={<><b>{p.who}</b><span>{p.label}</span><span className="figure">{exact(p.amount)} {p.token}</span><span className="when">{p.next ? `${p.rhythm}, next on ${day(p.next.due)}` : `${count(p.paid, "payment")} made`}</span><Stamp tone={STATE[p.state][0]}>{STATE[p.state][1]}</Stamp></>}>
            <Plan p={p} />
          </Fold>
        ))}</ul>
      ) : <Sheet><p className="nothing">{show === "ended" ? "No payment has ended yet." : "Say who to pay, how much and how often. You check it once, and Scrip pays it on the day."}</p></Sheet>}
    </>
  );
}

function Plan({ p }: { p: Payment }) {
  const { view: v, act, base, busy } = useDesk();
  const [asking, setAsking] = useState<"amount" | "end" | null>(null);
  const coming = v.upcoming.filter((u) => u.scheduleId === p.id);
  const facts = [["How often", p.rhythm], ["Since", day(p.start)], ["Paid so far", count(p.paid, "time")], ...(p.critical ? [["When money is short", "Goes before the others"]] : [])];
  return (
    <>
      <dl className="facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {p.state === "approval" && <div className="remark"><p>Scrip pays nothing here until you say yes.</p><button className="main" onClick={() => go(`${base}/approvals?item=${encodeURIComponent(p.id)}`)}>Look at it</button></div>}
      {!ended(p) && (
        <>
          <h3>In the next two weeks</h3>
          {coming.length ? <ul className="dates">{coming.map((u) => (
            <li key={u.ref}><time dateTime={u.due}>{day(u.due)}</time><StatusStamp status={u.status} short={u.short} />{u.status !== "sending" && <button className="link" disabled={busy} onClick={() => act({ do: "skip", id: p.id, ref: u.ref }, `Nothing will be paid on ${day(u.due)}`)}>Skip this date</button>}</li>
          ))}</ul> : <p>No date falls in them.</p>}
          <div className="answer">
            <p>Dates cannot be moved, so that no date is ever paid twice. To change them, end this payment and add a new one.</p>
            <div className="actions">
              <button disabled={busy} onClick={() => setAsking("amount")}>Change the amount</button>
              <button disabled={busy} onClick={() => act({ do: "pause", id: p.id, paused: p.state !== "paused" }, p.state === "paused" ? `${p.who} is paid again` : `Nothing goes to ${p.who} for now`)}>{p.state === "paused" ? "Resume" : "Pause"}</button>
              <button className="risk" disabled={busy} onClick={() => setAsking("end")}>End this payment</button>
            </div>
          </div>
        </>
      )}
      {asking === "amount" && <NewAmount who={p.who} was={p.amount} token={p.token} onClose={() => setAsking(null)} onSave={(amount) => act({ do: "amount", id: p.id, amount }, "Changed. The new amount waits for your yes.")} />}
      {asking === "end" && <Sure title="End this payment?" yes="End it" onYes={() => void act({ do: "cancel", id: p.id }, `The payment to ${p.who} has ended`)} onClose={() => setAsking(null)}>{p.who} gets nothing more for “{p.label}”. You cannot undo this, but you can add a new payment. Money that is already on its way still arrives.</Sure>}
    </>
  );
}

function People() {
  const { view: v, editPayee, newPayment, demo } = useDesk();
  if (!v.payees.length) return <Sheet><p className="nothing">Nobody yet. Ask the person for the Pay Address in their AnomaPay app.</p></Sheet>;
  return (
    <Sheet>
      <ul className="people">{v.payees.map((p) => (
        <li key={p.id}>
          <b>{p.name}</b><code>{demo ? "made-up address" : cut(p.address, 10, 8)}</code>
          <span>{p.blocked ? <Stamp tone="bad">Blocked</Stamp> : p.paid ? `Paid ${count(p.paid, "time")}` : "Never paid"}</span>
          <div className="actions"><button className="slim" onClick={() => editPayee(p.id)}>Edit</button>{!p.blocked && <button className="slim" onClick={() => newPayment(p.id)}>Pay</button>}</div>
        </li>
      ))}</ul>
    </Sheet>
  );
}
