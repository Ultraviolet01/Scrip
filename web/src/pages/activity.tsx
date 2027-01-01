import { useState } from "react";
import { Arrow } from "../icons.tsx";
import type { Row } from "../model/view.ts";
import { count, cut, exact, Head, KindPill, Money, Search, useDesk, when } from "../parts.tsx";
import { exportCsv } from "../export.ts";

const TABS = { all: "All", auto: "Automatic", approved: "Approved", sending: "On its way", failed: "Failed", deposit: "Top-ups", change: "Your changes" } as const;
const PAGE = 20;
const MONTH = 30 * 86_400_000;

export function Activity({ query }: { query: string }) {
  const { view: v, demo } = useDesk();
  const [tab, setTab] = useState<keyof typeof TABS>("all");
  const [q, setQ] = useState(query);
  const [shown, setShown] = useState(PAGE);
  const words = q.trim().toLowerCase();
  const found = v.history.filter((r) => (tab === "all" || r.kind === tab) && (!words || `${r.what} ${r.detail} ${r.tx ?? ""}`.toLowerCase().includes(words)));
  const month = v.history.filter((r) => v.now - r.at < MONTH);
  const paid = month.filter((r) => r.kind === "auto" || r.kind === "approved");
  const alone = paid.filter((r) => r.kind === "auto").length;
  const no = month.filter((r) => r.answer === "no").length;
  const pick = (t: keyof typeof TABS) => { setTab(t); setShown(PAGE); };
  return (
    <>
      <Head title="Activity" sub="Every move, and the rule it followed">
        <Search value={query} onChange={setQ} />
        <button className="btn" onClick={() => exportCsv(found)} disabled={!found.length}>Export CSV</button>
      </Head>
      <div className="four">
        <div className="card pad"><span>Paid, last 30 days</span><Money n={paid.reduce((n: bigint, r: Row) => n + r.amount!, 0n)} token={new Set(paid.map((r) => r.token)).size > 1 ? "USDC and USDT" : paid[0]?.token ?? "USDC"} className="mid" /></div>
        <div className="card pad"><span>Handled alone</span><div className="serif mid">{alone} of {paid.length}{paid.length > 0 && <small>{Math.round((alone / paid.length) * 100)}%</small>}</div></div>
        <div className="card pad"><span>You approved</span><div className="serif mid">{paid.length - alone}{v.approvals.length > 0 && <small className="warn-t">{v.approvals.length} still open</small>}</div></div>
        <div className="card pad"><span>You turned down</span><div className="serif mid">{no}</div></div>
      </div>
      <section className="card table-card">
        <div className="table-top"><div className="seg" role="group" aria-label="Filter">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((t) => <button key={t} className={tab === t ? "on" : ""} aria-pressed={tab === t} onClick={() => pick(t)}>{TABS[t]}</button>)}</div></div>
        {found.length ? (
          <table className="table log">
            <thead><tr><th>When</th><th>What happened</th><th className="r">Amount</th><th>Outcome</th><th>Why</th><th>Proof</th></tr></thead>
            <tbody>{found.slice(0, shown).map((r) => (
              <tr key={r.key}>
                <td className="nowrap quiet-t">{when(r.at)}</td>
                <td className="what">{r.what}</td>
                <td className="r num nowrap">{r.amount === undefined ? "" : `${exact(r.amount)} ${r.token}`}</td>
                <td><KindPill row={r} /></td>
                <td className="why-t">{r.detail}</td>
                <td className="nowrap">{r.tx ? <a className="mono" href={`https://bscscan.com/tx/${r.tx}`} target="_blank" rel="noreferrer">{cut(r.tx)}<Arrow size={13} /></a> : r.kind === "auto" || r.kind === "approved" ? <span className="quiet-t">{demo ? "none, demo" : ""}</span> : ""}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="empty">{words ? `Nothing matches "${q}".` : "Nothing here yet."}</p>}
        {found.length > 0 && (
          <div className="table-foot"><span>Showing {Math.min(shown, found.length)} of {count(found.length, "line")}</span>{shown < found.length && <button className="btn" onClick={() => setShown(shown + PAGE)}>Load more</button>}</div>
        )}
      </section>
      <p className="fine">The proof link shows a private transfer on BNB Chain. It does not show who was paid or how much.</p>
    </>
  );
}
