import { useState } from "react";
import { exportCsv } from "../export.ts";
import { Sign } from "../icons.tsx";
import type { Row, View } from "../model/view.ts";
import { amount, clock, count, exact, KindStamp, localDay, OnChain, Sheet, Title, useDesk } from "../parts.tsx";

const SHOW: [id: Row["kind"] | "all", text: string][] = [["all", "Everything"], ["auto", "Paid by itself"], ["approved", "Paid after your yes"], ["sending", "On its way"], ["failed", "Did not go through"], ["deposit", "Top-ups"], ["change", "Your changes"]];
const STEP = 25, MONTH_MS = 30 * 86_400_000;

/** The last month in a sentence. */
function month(v: View): string {
  const rows = v.history.filter((r) => v.now - r.at < MONTH_MS), paid = rows.filter((r) => r.kind === "auto" || r.kind === "approved");
  if (!paid.length) return "Scrip has paid nobody in the last 30 days.";
  const sums = (["USDC", "USDT"] as const).map((t) => [t, paid.filter((r) => r.token === t).reduce((n, r) => n + r.amount!, 0n)] as const).filter(([, n]) => n > 0n).map(([t, n]) => `${amount(n)} ${t}`).join(" and ");
  const alone = paid.filter((r) => r.kind === "auto").length, no = rows.filter((r) => r.answer === "no").length;
  return `In the last 30 days Scrip paid ${sums} in ${count(paid.length, "payment")}: ${alone} by itself, ${paid.length - alone} after your yes.${no ? ` You said no ${count(no, "time")}.` : ""}`;
}

export function Activity({ query }: { query: string }) {
  const { view: v, demo } = useDesk();
  const [kind, setKind] = useState<(typeof SHOW)[number][0]>("all");
  const [words, setWords] = useState(query);
  const [most, setMost] = useState(STEP);
  const wanted = words.trim().toLowerCase();
  const found = v.history.filter((r) => (kind === "all" || kind === r.kind) && [r.what, r.detail, r.tx ?? ""].some((s) => s.toLowerCase().includes(wanted)));
  const shown = found.slice(0, most), days = [...new Set(shown.map((r) => localDay(r.at)))];
  return (
    <>
      <Title text="Activity" actions={<button disabled={!found.length} onClick={() => exportCsv(found)}>Save as CSV</button>}>{month(v)}</Title>
      <div className="finder">
        <label className="find"><Sign of="glass" /><input type="search" aria-label="Find a person, a payment or a transaction" placeholder="Find a person or a payment" value={words} onChange={(e) => setWords(e.target.value)} /></label>
        <select aria-label="Show" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setMost(STEP); }}>{SHOW.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
      </div>
      {found.length > 0 && <Sheet>{days.map((d) => (
        <section key={d} className="a-day">
          <h2>{d.replace(/ (?=\S+$)/, "\u00a0")}</h2>
          <ul className="entries">{shown.filter((r) => localDay(r.at) === d).map((r) => (
            <li key={r.key}>
              <time>{clock(r.at)}</time><b>{r.what}</b><span className="figure">{r.amount === undefined ? "" : `${exact(r.amount)} ${r.token}`}</span><KindStamp row={r} />
              {r.kind !== "change" && <small>{r.detail}{r.tx && <>. <OnChain path={`tx/${r.tx}`} /></>}</small>}
            </li>
          ))}</ul>
        </section>
      ))}</Sheet>}
      {!found.length && <Sheet><p className="nothing">{wanted ? `Nothing here has “${words.trim()}” in it.` : "Nothing here yet."}</p></Sheet>}
      {found.length > most && <button className="centre" onClick={() => setMost(most + STEP)}>Show {Math.min(STEP, found.length - most)} more of {found.length}</button>}
      <p className="small">{demo ? "In your own Scrip, each payment links to its transaction on BNB Chain." : "The link shows the transaction on BNB Chain."} There it is a private transfer, without the person or the amount.</p>
    </>
  );
}
