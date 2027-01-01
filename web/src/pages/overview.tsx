import { totalOf } from "../model/view.ts";
import { LoadLine } from "../icons.tsx";
import { ago, capital, count, day, exact, Head, KindPill, longDay, Money, Pill, Search, short, StatusPill, useDesk } from "../parts.tsx";
import { ForecastChart } from "../chart.tsx";
import { exportCsv } from "../export.ts";
import { go } from "../router.ts";
import { walletCards } from "./wallets.tsx";

export function Overview() {
  const { view: v, base, newPayment } = useDesk();
  const open = v.approvals.length;
  const fresh = !v.payments.length;
  const due = v.upcoming.reduce((n, u) => n + u.amount, 0n);
  const held = v.upcoming.filter((u) => u.status === "waiting");
  const recent = v.history.filter((r) => r.kind !== "change").slice(0, open || held.length ? 3 : 5);
  return (
    <>
      <Head title="Overview" sub={`${longDay(v.now)}${v.short ? ", money runs short ahead" : ""}${open ? `, ${count(open, "item")} ${open === 1 ? "needs" : "need"} you` : v.concerns.length ? "" : ", nothing needs you"}`}>
        <Search />
        <button className="btn" onClick={() => exportCsv(v.history)} disabled={!v.history.length}>Export</button>
        <button className="btn primary" onClick={() => newPayment()}>New payment</button>
      </Head>

      {fresh && <Start />}
      {v.concerns.length > 0 && (
        <section className="card notes">
          <h2>Scrip ran into something</h2>
          <ul>{v.concerns.map((c) => <li key={c}>{capital(c)}</li>)}</ul>
        </section>
      )}

      <div className="ov-top">
        <section className="card pad">
          <h2 className="quiet">All your money</h2>
          <Money n={v.known ? v.total : undefined} token={v.money.USDT && totalOf(v.money.USDT) > 0n ? "USDC and USDT" : "USDC"} />
          <p className="sub">{v.known ? `${short(v.money[v.token]?.private ?? 0n)} ${v.token} of it is private and ready to send` : "Scrip has not read your balances yet"}</p>
          {v.known
            ? <><p className="chart-title">{v.token} left after each payment, next 14 days</p><ForecastChart view={v} /></>
            : <p className="empty">Once Scrip runs, this shows your money after each coming payment.</p>}
        </section>

        <section className={`needs ${open ? "" : "calm"}`}>
          <div className="needs-top">
            <h2>Needs you</h2>
            {open > 0 && <span>{open} open</span>}
          </div>
          {open === 0 && <p>Nothing waits for you. New payments and ones over your limit show up here.</p>}
          {v.approvals.slice(0, 3).map((a) => (
            <button key={a.key} className="needs-item" onClick={() => go(`${base}/approvals?item=${encodeURIComponent(a.key)}`)}>
              <b><span>{a.who}</span><span className="num">{exact(a.amount)} {a.token}</span></b>
              <span>{capital(a.checks.filter((c) => c.serious).flatMap((c) => c.problems)[0] ?? a.reasons[0] ?? "")}</span>
            </button>
          ))}
          {open > 0 && <button className="btn primary wide" onClick={() => go(`${base}/approvals`)}>Review {count(open, "item")}</button>}
        </section>
      </div>

      <div className="three">{walletCards(v).map((w) => (
        <button key={w.id} className="card pad wallet" onClick={() => go(`${base}/wallets?w=${w.id}`)}>
          <span className="wallet-top"><b>{w.name}</b><span className="tag">{w.tag}</span></span>
          <Money n={v.known ? w.amount : undefined} token={v.token} className="mid" />
          <span className="bar"><i style={{ width: `${v.total > 0n ? Number((w.amount * 100n) / v.total) : 0}%` }} /></span>
          <span className="small">{w.note}</span>
          <Pill tone={w.tone}>{w.pill}</Pill>
        </button>
      ))}</div>

      <div className="ov-bottom">
        <section className="card pad">
          <div className="card-head">
            <div><h2>What Scrip did</h2><p className="sub">Every move, with the rule it followed</p></div>
            <button className="btn text" onClick={() => go(`${base}/activity`)}>View all</button>
          </div>
          <ul className="moves">
            {v.approvals.slice(0, 2).map((a) => <Move key={a.key} pill={<Pill tone="warn">Asks you</Pill>} what={`Pay ${a.who}`} sum={`${exact(a.amount)} ${a.token}`} time="now" why={capital(a.reasons.at(-1) ?? "")} />)}
            {held.slice(0, 2).map((u) => <Move key={u.ref} pill={<StatusPill status={u.status} />} what={`Pay ${u.who}`} sum={`${exact(u.amount)} ${u.token}`} time="now" why={capital(u.reason ?? "")} />)}
            {recent.map((r) => <Move key={r.key} pill={<KindPill row={r} />} what={r.what} sum={r.amount === undefined ? "" : `${exact(r.amount)} ${r.token}`} time={ago(v.now - r.at)} why={r.detail} />)}
          </ul>
          {!recent.length && !open && <p className="empty">Nothing yet. Payments show up here once Scrip has sent them.</p>}
        </section>

        <div className="stack">
          <section className="card pad">
            <h2>Upcoming payments</h2>
            <p className="sub">Next 14 days{due > 0n ? `, ${short(due)} out` : ""}</p>
            {v.upcoming.length ? (
              <table className="table tidy">
                <thead><tr><th>Payee</th><th>Due</th><th className="r">Amount</th><th className="r">Status</th></tr></thead>
                <tbody>{v.upcoming.slice(0, 7).map((u) => (
                  <tr key={u.ref}><td>{u.who}</td><td className="nowrap quiet-t">{day(u.due)}</td><td className="r num">{exact(u.amount)}</td><td className="r"><StatusPill status={u.status} short={u.short} /></td></tr>
                ))}</tbody>
              </table>
            ) : <p className="empty">No payments in the next two weeks.</p>}
            {v.upcoming.length > 7 && <button className="btn text" onClick={() => go(`${base}/payments`)}>And {v.upcoming.length - 7} more</button>}
          </section>
          <section className="card pad">
            <div className="card-head"><h2><LoadLine className="brass" />Your limits</h2><button className="btn text" onClick={() => go(`${base}/rules`)}>Change</button></div>
            <dl className="facts">
              <div><dt>One payment</dt><dd>{short(v.limits.perPayment)}</dd></div>
              <div><dt>Any 24 hours</dt><dd>{short(v.limits.usedToday)} of {short(v.limits.perDay)} used</dd></div>
              <div><dt>Above either</dt><dd>Asks you first</dd></div>
              <div><dt>Payees</dt><dd>{v.payees.filter((p) => !p.blocked).length} allowed, {v.payees.filter((p) => p.blocked).length} blocked</dd></div>
            </dl>
          </section>
        </div>
      </div>
    </>
  );
}

function Move({ pill, what, sum, time, why }: { pill: React.ReactNode; what: string; sum: string; time: string; why: string }) {
  return (
    <li>
      <div className="move-line">{pill}<b>{what}</b><span className="num">{sum}</span><time>{time}</time></div>
      <p>{why}</p>
    </li>
  );
}

/** Shown until there is a first payment. */
function Start() {
  const { view: v, base, newPayment } = useDesk();
  const steps = [
    { done: v.limits.perPayment > 0n, title: "Set your limits", text: "They start at zero, so Scrip pays nothing alone until you do.", go: () => go(`${base}/rules`), label: "Set limits" },
    { done: v.total > 0n, title: "Add money", text: "Send USDC or USDT to Scrip's wallet, and a little BNB for network fees.", go: () => go(`${base}/wallets?w=wallet`), label: "See the address" },
    { done: false, title: "Add your first payment", text: "Once or on repeat. You approve it, and Scrip pays it on time.", go: () => newPayment(), label: "New payment" },
  ];
  return (
    <section className="setup">
      <h2 className="serif">Three steps to your first private payment</h2>
      <ol>{steps.map((s) => (
        <li key={s.title} className={s.done ? "done" : ""}>
          <div><b>{s.title}</b><span>{s.text}</span></div>
          {s.done ? <Pill tone="good">Done</Pill> : <button className="btn sm" onClick={s.go}>{s.label}</button>}
        </li>
      ))}</ol>
    </section>
  );
}
