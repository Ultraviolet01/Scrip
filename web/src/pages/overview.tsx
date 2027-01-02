import { Forecast } from "../chart.tsx";
import { totalOf, type Approval, type Upcoming, type View } from "../model/view.ts";
import { capital, count, day, exact, KindStamp, Sheet, short, Stamp, StatusStamp, Sum, Title, useDesk } from "../parts.tsx";
import { go } from "../router.ts";

/** The first thing worth saying today, and the next. */
function news(v: View): [string, string] {
  const open = v.approvals.length, asks = `${count(open, "payment")} ${open === 1 ? "needs" : "need"} your answer`;
  if (v.short) return [`Money runs out on ${day(v.short.on)}`, `Add ${short(v.short.missing)} ${v.short.token} before then.${open ? ` ${asks}.` : ""}`];
  if (!v.known) return ["Scrip is ready to start", open ? `${asks}.` : "It has not looked at your money yet."];
  return [open ? asks : "Nothing needs you", "There is enough for everyone in the next two weeks."];
}

export function Overview() {
  const { view: v, base, newPayment } = useDesk();
  const next = v.upcoming.slice(0, 8);
  const [big, small] = news(v);
  const latest = v.history.filter((r) => r.kind !== "change").slice(0, 6);
  return (
    <>
      <Title text={big} actions={<button className="main" onClick={() => newPayment()}>New payment</button>}>{small}</Title>

      {!v.payments.length && <FirstSteps />}
      {v.concerns.length > 0 && <div className="remark is-bad"><ul>{v.concerns.map((c) => <li key={c}>{capital(c)}</li>)}</ul></div>}
      {v.approvals.length > 0 && <ul className="slips">{v.approvals.map((a) => <li key={a.key}><Slip a={a} /></li>)}</ul>}

      <div className="wide-and-side">
        <div>
          <Sheet title="The next two weeks" note={v.known ? `What is left of your ${v.token} after each payment` : undefined} className="ahead">
            {v.known ? <><Sum n={totalOf(v.money[v.token])} token={v.token} size="giant" /><Forecast view={v} /></> : <p className="nothing">Once Scrip has run, this shows how long your money lasts.</p>}
          </Sheet>
          <Places />
        </div>
        <Sheet title="Next to be paid" aside={<a className="link" href={`${base}/payments`} onClick={(e) => { e.preventDefault(); go(`${base}/payments`); }}>All payments</a>}>
          {next.length ? <Days list={next} /> : <p className="nothing">Nobody in the next two weeks.</p>}
        </Sheet>
      </div>

      <Sheet title="Latest" aside={<a className="link" href={`${base}/activity`} onClick={(e) => { e.preventDefault(); go(`${base}/activity`); }}>All activity</a>}>
        {latest.length ? (
          <ul className="entries">{latest.map((r) => (
            <li key={r.key}><b>{r.what}</b><span className="figure">{r.amount === undefined ? "" : `${exact(r.amount)} ${r.token}`}</span><KindStamp row={r} /><small>{r.detail}</small></li>
          ))}</ul>
        ) : <p className="nothing">Payments show up here once Scrip has sent them.</p>}
      </Sheet>
    </>
  );
}

/** A yellow slip: someone is waiting for a yes or a no. */
function Slip({ a }: { a: Approval }) {
  const { base } = useDesk();
  const alarm = a.checks.find((c) => c.serious && c.problems.length)?.problems[0];
  return (
    <button className="slip" onClick={() => go(`${base}/approvals?item=${encodeURIComponent(a.key)}`)}>
      <b>{a.who}</b><span className="figure">{exact(a.amount)} {a.token}</span>
      <span>{capital(alarm ?? a.reasons[0] ?? a.label)}</span>
      <i>{alarm ? "Look closely" : "Answer"}</i>
    </button>
  );
}

function Days({ list }: { list: Upcoming[] }) {
  const days = [...new Set(list.map((u) => u.due))];
  return (
    <ol className="days">{days.map((d) => (
      <li key={d}>
        <time dateTime={d}>{day(d)}</time>
        <ul>{list.filter((u) => u.due === d).map((u) => <li key={u.ref}><b>{u.who}</b><span className="figure">{exact(u.amount)}</span><StatusStamp status={u.status} short={u.short} /></li>)}</ul>
      </li>
    ))}</ol>
  );
}

/** Where the money is, and which part of it nobody else can see. */
function Places() {
  const { view: v, base } = useDesk();
  const m = v.money[v.token];
  if (!m) return null;
  const parts = [
    { id: "private", name: "Private", sum: m.private + m.arriving, note: "Nobody else can see this" },
    { id: "contract", name: "In your contract", sum: m.contract, note: v.allowance?.locked ? "Locked" : `Scrip may take ${short(m.drawable)} now` },
    { id: "wallet", name: "In Scrip's wallet", sum: m.wallet, note: "Passes through here" },
  ];
  const all = totalOf(m);
  return (
    <Sheet title="Where your money is" aside={<a className="link" href={`${base}/wallets`} onClick={(e) => { e.preventDefault(); go(`${base}/wallets`); }}>Wallets</a>}>
      <div className="share" aria-hidden="true">{parts.map((p) => p.sum > 0n && <i key={p.id} className={`of-${p.id}`} style={{ flexGrow: Number((p.sum * 1000n) / (all || 1n)) }} />)}</div>
      <dl className="places">{parts.map((p) => <div key={p.id}><dt><i className={`of-${p.id}`} />{p.name}</dt><dd><Sum n={p.sum} token={v.token} /><small>{p.note}</small></dd></div>)}</dl>
    </Sheet>
  );
}

/** Until there is a first payment. */
function FirstSteps() {
  const { view: v, base, newPayment } = useDesk();
  const steps: [title: string, text: string, done: boolean, label: string, act: () => void][] = [
    ["Say what Scrip may pay alone", "Your limits start at zero, so nothing leaves without you.", v.limits.perPayment > 0n, "Set limits", () => go(`${base}/rules`)],
    ["Put in some money", "USDC or USDT, and a little BNB for network fees.", v.total > 0n, "Where to send it", () => go(`${base}/wallets?add=wallet`)],
    ["Say who to pay", "Once or on repeat. You check it, and Scrip pays it on the day.", false, "New payment", newPayment],
  ];
  return (
    <Sheet title="Your first private payment takes three things">
      <ol className="steps">{steps.map(([title, text, done, label, act]) => <li key={title}><b>{title}</b><span>{text}</span>{done ? <Stamp tone="good">Done</Stamp> : <button onClick={() => act()}>{label}</button>}</li>)}</ol>
    </Sheet>
  );
}
