import { useState } from "react";
import { Sign } from "../icons.tsx";
import type { Approval } from "../model/view.ts";
import { ago, capital, count, cut, day, exact, Fold, KindStamp, NewAmount, Sheet, short, Stamp, Title, useDesk } from "../parts.tsx";
import { go } from "../router.ts";

const alarming = (a: Approval) => a.checks.some((c) => c.serious && c.problems.length > 0);

export function Approvals({ selected }: { selected: string | null }) {
  const { view: v, base } = useDesk();
  const [more, setMore] = useState(false);
  const open = selected === "none" ? undefined : v.approvals.find((a) => a.key === selected) ?? v.approvals[0];
  const past = v.history.filter((r) => r.answer);
  return (
    <>
      <Title text="Approvals">{v.approvals.length ? `${count(v.approvals.length, "payment")} ${v.approvals.length === 1 ? "waits" : "wait"} for your yes or no. Nothing below is paid without it.` : "Nothing waits for you."}</Title>
      {v.approvals.length ? (
        <ul className="folds asks">{v.approvals.map((a) => (
          <Fold key={a.key} open={a === open} onToggle={() => go(`${base}/approvals?item=${a === open ? "none" : encodeURIComponent(a.key)}`)} className={alarming(a) ? "is-bad" : ""}
            head={<><b>{a.who}</b><span>{a.label}</span><span className="figure">{exact(a.amount)} {a.token}</span>{alarming(a) ? <Stamp tone="bad">Look closely</Stamp> : <Stamp tone="ask">{a.kind === "date" ? "This date only" : a.repeats ? "On repeat" : "New"}</Stamp>}</>}>
            <Case key={a.key + a.terms} a={a} />
          </Fold>
        ))}</ul>
      ) : <Sheet><p className="nothing">New payments come here first, and so do changed ones and anything over your limits. The rest is paid on its day without a question.</p></Sheet>}
      {past.length > 0 && (
        <Sheet title="Your earlier answers">
          <ul className="entries short">{past.slice(0, more ? 40 : 5).map((r) => <li key={r.key}><span>{r.what.replace(/^(Approved|Turned down|Cancelled)( one payment:)? /, "")}</span><KindStamp row={r} /><time>{ago(v.now - r.at)}</time></li>)}</ul>
          {past.length > 5 && !more && <button className="link" onClick={() => setMore(true)}>Show more</button>}
        </Sheet>
      )}
    </>
  );
}

/** Everything to know before answering one of them. */
function Case({ a }: { a: Approval }) {
  const { view: v, act, busy } = useDesk();
  const [editing, setEditing] = useState(false);
  const [called, setCalled] = useState(false);
  const alarm = alarming(a), late = a.due < new Date(v.now).toISOString().slice(0, 10);
  // What a check already says is not said twice.
  const said = new Set(a.checks.flatMap((c) => c.problems)), whys = a.reasons.filter((r) => !said.has(r));
  const say = (yes: boolean) => {
    const done = yes ? `${a.who} will be paid` : `${a.who} will not be paid`;
    if (a.kind === "date") return act({ do: "answer", id: a.scheduleId, ref: a.ref!, reply: yes ? "approve" : "reject", terms: a.terms }, done);
    return act(yes ? { do: "approve", id: a.scheduleId, terms: a.terms } : { do: "cancel", id: a.scheduleId }, done);
  };
  const promise = a.kind === "date" ? "Your yes counts for this date only." : a.repeats ? "One yes is enough: Scrip keeps paying it until the amount or the address changes." : `Scrip pays it once, on ${day(a.due)}.`;
  return (
    <>
      <div className="case">
        <div>
          <dl className="slip-lines">
            <div><dt>To</dt><dd>{a.who}<code title={a.address}>{cut(a.address, 10, 10)}</code></dd></div>
            <div><dt>For</dt><dd>{a.label}</dd></div>
            <div><dt>{late ? "Was due" : "On"}</dt><dd>{day(a.due)}{a.repeats && a.kind === "payment" && `, then ${a.rhythm.toLowerCase()}`}</dd></div>
            <div><dt>Amount</dt><dd className="figure">{exact(a.amount)} {a.token}<small>and a fee of up to {short(v.limits.maxFee)} {a.token}</small></dd></div>
          </dl>
          <p className="outside"><span className="print" aria-hidden="true" /><span>What the world sees: <b>a private transfer.</b> No name and no amount.</span></p>
          {a.memo && <figure className="quote"><figcaption>The invoice says</figcaption><blockquote tabIndex={0}>{a.memo}</blockquote></figure>}
        </div>
        <div>
          {whys.length > 0 && <><h3>Why it asks</h3><ul className="whys">{whys.map((r) => <li key={r}>{capital(r)}</li>)}</ul></>}
          <h3>What Scrip checked</h3>
          <ul className="checked">{a.checks.map((c) => {
            const fine = !c.problems.length;
            return <li key={c.name} className={fine ? "is-good" : c.serious ? "is-bad" : "is-ask"}><Sign of={fine ? "tick" : c.serious ? "cross" : "glass"} /><span>{fine ? c.name : c.problems.map(capital).join(". ")}</span></li>;
          })}</ul>
          <p className="small">These are plain rules. No AI decides here.</p>
        </div>
      </div>
      <div className="answer">
        {alarm && <label className="box"><input type="checkbox" checked={called} onChange={(e) => setCalled(e.target.checked)} />I asked {a.who} in person or on a number I already had, not by answering the invoice.</label>}
        <p>{promise}</p>
        <div className="actions">
          <button className="main" disabled={busy || (alarm && !called)} onClick={() => say(true)}>Yes, pay it</button>
          <button className="risk" disabled={busy} onClick={() => say(false)}>No</button>
          <button className="bare" disabled={busy} onClick={() => setEditing(true)}>Change the amount</button>
        </div>
      </div>
      {editing && <NewAmount who={a.who} was={a.amount} token={a.token} onClose={() => setEditing(false)} onSave={(amount) => act({ do: "amount", id: a.scheduleId, amount }, "Changed. The new amount waits for your yes.")} />}
    </>
  );
}
