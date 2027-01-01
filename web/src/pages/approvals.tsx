import { useState } from "react";
import { Check, Lock, Shield, X } from "../icons.tsx";
import type { Approval } from "../model/view.ts";
import { ago, amount, AmountDialog, capital, cut, day, exact, Head, KindPill, Money, Pill, Search, short, useDesk } from "../parts.tsx";
import { go } from "../router.ts";

const kindOf = (a: Approval) => (a.checks.some((c) => c.serious && c.problems.length) ? <Pill tone="bad">Look closely</Pill> : a.kind === "date" ? <Pill tone="warn">One date</Pill> : <Pill tone="warn">{a.repeats ? "Repeating" : "New payment"}</Pill>);

export function Approvals({ selected }: { selected: string | null }) {
  const { view: v, base } = useDesk();
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  const item = v.approvals.find((a) => a.key === selected) ?? v.approvals[0];
  const decided = v.history.filter((r) => r.answer);
  return (
    <>
      <Head title="Approvals" sub={v.approvals.length ? `${v.approvals.length} waiting for you` : "Nothing waits for you"}><Search /></Head>
      <div className="split">
        <section className="card list">
          <div className="seg" role="group" aria-label="Which approvals">
            <button className={tab === "waiting" ? "on" : ""} aria-pressed={tab === "waiting"} onClick={() => setTab("waiting")}>Waiting ({v.approvals.length})</button>
            <button className={tab === "decided" ? "on" : ""} aria-pressed={tab === "decided"} onClick={() => setTab("decided")}>Decided</button>
          </div>
          {tab === "waiting" && v.approvals.map((a) => (
            <button key={a.key} className={`item ${a === item ? "on" : ""}`} aria-pressed={a === item} onClick={() => go(`${base}/approvals?item=${encodeURIComponent(a.key)}`)}>
              <span className="item-row">{kindOf(a)}<small>due {day(a.due)}</small></span>
              <span className="item-row"><b>{a.who}</b><span className="num nowrap">{exact(a.amount)} {a.token}</span></span>
              <span className="small">{a.label}, {a.rhythm.toLowerCase()}</span>
            </button>
          ))}
          {tab === "waiting" && !v.approvals.length && <p className="empty">You are up to date.</p>}
          {(tab === "decided" || v.approvals.length < 4) && decided.length > 0 && (
            <>
              {tab === "waiting" && <p className="list-label">Recently decided</p>}
              {decided.slice(0, tab === "waiting" ? 3 : 30).map((r) => (
                <div key={r.key} className="item still"><span className="item-row"><KindPill row={r} /><small>{ago(v.now - r.at)}</small></span><span>{r.what.replace(/^(Approved|Turned down|Cancelled)( one payment:)? /, "")}</span></div>
              ))}
            </>
          )}
          {tab === "decided" && !decided.length && <p className="empty">Your answers will be listed here.</p>}
        </section>
        {item ? <Detail key={item.key + item.terms} a={item} /> : <section className="card pad blank"><Shield size={28} /><h2>Nothing to decide</h2><p>Scrip asks you about new payments, changed ones, and anything over your limits. Everything else it pays on time by itself.</p></section>}
      </div>
    </>
  );
}

function Detail({ a }: { a: Approval }) {
  const { view: v, act, busy } = useDesk();
  const [edit, setEdit] = useState(false);
  const serious = a.checks.some((c) => c.serious && c.problems.length);
  const [sure, setSure] = useState(false);
  const free = v.money[a.token]?.private;
  const answer = (reply: "approve" | "reject") =>
    a.kind === "date"
      ? act({ do: "answer", id: a.scheduleId, ref: a.ref!, reply, terms: a.terms }, reply === "approve" ? `Approved for ${a.who}` : "Turned down. It will not be paid.")
      : act(reply === "approve" ? { do: "approve", id: a.scheduleId, terms: a.terms } : { do: "cancel", id: a.scheduleId }, reply === "approve" ? `Approved for ${a.who}` : "Turned down. It will not be paid.");
  return (
    <section className="card pad detail">
      <div className="detail-top"><Pill tone={serious ? "bad" : "warn"}>{serious ? "Look closely before you approve" : "Needs your approval"}</Pill><small>{a.label}</small></div>
      <div className="card-head">
        <div><h2 className="name">{a.who}</h2><Money full n={a.amount} token={a.token} className="huge" /></div>
        <div className="due"><span>{a.due < new Date(v.now).toISOString().slice(0, 10) ? "Was due" : "Due"}</span><b className="serif">{day(a.due)}</b></div>
      </div>

      <div className="flow">
        <div><small>AnomaPay</small><b>Your private balance</b><span className="num">{free === undefined ? "Not read yet" : `${amount(free)} now`}</span></div>
        <div className="flow-arrow"><svg viewBox="0 0 130 12" aria-hidden="true"><path d="M1 6h126M120 1l7 5-7 5" /></svg><b>Private transfer</b><small>fee up to {short(v.limits.maxFee)} {a.token}</small></div>
        <div><small>Pay Address</small><b>{a.who}</b><span className="mono" title={a.address}>{cut(a.address, 8, 8)}</span></div>
      </div>
      <p className="seen"><Lock size={16} />On BNB Chain this shows as a private transfer, without the name or the amount.</p>

      <h3 className="sec-title">Why Scrip asks</h3>
      <ol className="why">{a.reasons.map((r) => <li key={r}>{capital(r)}</li>)}</ol>
      {a.memo && <blockquote tabIndex={0}><small>Text on the invoice</small>{a.memo}</blockquote>}

      <div className="sec"><h3><Shield size={18} />Checks</h3><span>plain rules, no AI</span></div>
      <ul className="checks">{a.checks.map((c) => (
        <li key={c.name} className={!c.problems.length ? "ok" : c.serious ? "bad" : "warn"}>
          <i>{!c.problems.length ? <Check size={13} /> : c.serious ? <X size={13} /> : "!"}</i>
          <span>{c.problems.length ? c.problems.map(capital).join(". ") : c.name}</span>
          <b>{!c.problems.length ? "Fine" : c.serious ? "Look closely" : "Your call"}</b>
        </li>
      ))}</ul>

      {serious && <label className="tick"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />I checked this with {a.who} by phone or in person, not by replying to the invoice.</label>}
      <div className="detail-foot">
        <p>{a.kind === "date" ? "This covers this date only." : a.repeats ? `${a.rhythm}. Approve it once, and Scrip keeps paying it while the amount and address stay the same.` : `Scrip pays it once, on ${day(a.due)}.`}</p>
        <div className="buttons">
          <button className="btn danger" disabled={busy} onClick={() => answer("reject")}>Turn down</button>
          <button className="btn" disabled={busy} onClick={() => setEdit(true)}>Change amount</button>
          <button className="btn primary" disabled={busy || (serious && !sure)} onClick={() => answer("approve")}>Approve</button>
        </div>
      </div>
      {edit && <AmountDialog title={`Amount for ${a.who}`} was={a.amount} token={a.token} onClose={() => setEdit(false)} onSave={(amount) => act({ do: "amount", id: a.scheduleId, amount }, "Amount changed. It needs your approval.")} />}
    </section>
  );
}
