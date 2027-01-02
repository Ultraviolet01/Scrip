// The public website: one payment, seen from both sides of the envelope.

import { useEffect, useState } from "react";
import { REPO } from "./app.tsx";
import { Logo, Sign } from "./icons.tsx";

/** The same payment in the hands of five readers. What someone cannot see is left out here. */
const READERS: { who: string; note: string; to?: string; what?: string; sum?: string; on?: string }[] = [
  { who: "You", note: "Everything", to: "Ana Silva", what: "Design, weekly pay", sum: "320.00 USDC", on: "8 Jan" },
  { who: "Ana", note: "Her own pay, and nobody else’s", to: "Ana Silva", sum: "320.00 USDC", on: "8 Jan" },
  { who: "Anyone looking at BNB Chain", note: "That some private transfer happened", on: "8 Jan" },
  { who: "Anyone looking at your contract", note: "Round top-ups, days earlier", sum: "500.00 USDC", on: "5 Jan" },
  { who: "AnomaPay, while it prepares the payment", note: "The addresses and the amount, but not what it is for", to: "Ana’s Pay Address", sum: "320.00 USDC", on: "8 Jan" },
];

export function Site() {
  return (
    <div className="site">
      <header className="site-top">
        <a href="/" aria-label="Scrip, home"><Logo /></a>
        <nav aria-label="Website"><a href="#how">How it works</a><a href="#readers">Who sees what</a><a href="#contract">Your contract</a></nav>
        <a className="button" href={REPO}>Code</a>
      </header>

      <main>
        <section className="opener">
          <div>
            <h1><span>Pay your team. </span><span>Keep it private.</span></h1>
            <p>Scrip pays your people and suppliers in USDC or USDT on BNB Chain, once or on repeat. They get their money, and the world does not get your payroll.</p>
            <div className="actions"><a className="button main" href="/demo">Try the demo</a><a className="button" href="#how">How it works</a></div>
          </div>
          <Envelope />
        </section>

        <section id="how" className="how">
          <h2>You say who and how much. Scrip remembers payday.</h2>
          <ol>
            <li>
              <div className="bit form-bit" aria-hidden="true"><p>Pay <b>Ben Okafor</b></p><p><b>640 USDC</b> every 2 weeks</p><p>starting <b>8 Jan</b></p></div>
              <h3>Write it down once</h3>
              <p>Add the person, the amount and the days, or drop in an invoice. Then say how much Scrip may pay without asking you.</p>
            </li>
            <li>
              <div className="bit week-bit" aria-hidden="true">{["Mon", "Tue", "Wed", "Thu", "Fri"].map((d, i) => <span key={d}>{d}<i style={{ top: `${[62, 24, 78, 41, 55][i]}%` }} /></span>)}</div>
              <h3>It goes out sealed, at odd hours</h3>
              <p>Each payment leaves privately through AnomaPay, at a different time each day, so nobody can work out when your payday is.</p>
            </li>
            <li>
              <div className="bit slip-bit" aria-hidden="true"><b>Northwlnd Hosting</b><span>80.00 USDC</span><p>The name looks like Northwind Hosting, but the address is new.</p></div>
              <h3>Odd things wait for you</h3>
              <p>A lookalike name, a changed address, a strange amount or anything over your limit stops there until you answer.</p>
            </li>
          </ol>
        </section>

        <section id="readers" className="readers">
          <h2>One payment, five readers</h2>
          <p>On an ordinary blockchain, paying one person shows them what everyone else gets. This is who can read what when Scrip pays, including the parts that are not perfect.</p>
          <table>
            <thead><tr><th>Who reads</th><th>To</th><th>For</th><th>Amount</th><th>Date</th></tr></thead>
            <tbody>{READERS.map((r) => (
              <tr key={r.who}>
                <th scope="row">{r.who}<small>{r.note}</small></th>
                {([["To", r.to], ["For", r.what], ["Amount", r.sum], ["Date", r.on]] as const).map(([name, text]) => <td key={name} data-name={name}>{text ?? <span className="print"><span className="unseen">hidden</span></span>}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </section>

        <section id="contract" className="two-keys">
          <div>
            <h2>Your money stays in your own contract</h2>
            <p>Scrip holds about what it needs for the next few days. The rest sits in a contract on BNB Chain that only your wallet controls. Someone who steals Scrip’s key gets what it holds at that moment and what is left of your limit, until you lock it.</p>
          </div>
          <dl>
            <div><dt>Your wallet can</dt><dd><ul>{["Change the limit", "Lock the contract", "Take everything back", "Give the job to another key"].map((t) => <li key={t}><Sign of="tick" />{t}</li>)}</ul></dd></div>
            <div><dt>Scrip’s key can</dt><dd><ul><li><Sign of="tick" />Take money, up to your limit</li>{["Change the limit", "Unlock the contract", "Take more"].map((t) => <li key={t} className="no"><Sign of="cross" /><s>{t}</s></li>)}</ul></dd></div>
          </dl>
        </section>

        <section className="closer">
          <h2>Run a payday that nobody can read</h2>
          <p>The demo has the real rules with made-up people and money. Scrip is new, and it has not sent a real payment yet.</p>
          <div className="actions"><a className="button main" href="/demo">Try the demo</a><a className="button" href={`${REPO}#readme`}>Run your own</a></div>
        </section>
      </main>
      <footer className="site-end"><p>Made for the BNB Chain Privacy Hackathon, on AnomaPay.</p><a href={REPO}>All the code is public</a></footer>
    </div>
  );
}

/** A payslip and its envelope. It seals itself once, and then whenever the visitor likes. */
function Envelope() {
  const [sealed, setSealed] = useState(false);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setTimeout(() => setSealed(true), 2200);
    return () => clearTimeout(timer);
  }, []);
  return (
    <figure className={`mailer ${sealed ? "is-sealed" : ""}`}>
      <div className="mailer-stage" aria-hidden="true">
        <div className="mailer-flap is-inside"><i className="print" /></div>
        <div className="mailer-back"><i className="print" /></div>
        <div className="mailer-slip">
          <p><b>Ana Silva</b><span>8 Jan</span></p>
          <p><span>Design, weekly pay</span></p>
          <p className="mailer-sum">320.00<i>USDC</i></p>
        </div>
        <div className="mailer-front"><p><b>A private transfer</b><span>on BNB Chain</span></p></div>
        <div className="mailer-flap is-outside" />
      </div>
      <figcaption>
        <p aria-live="polite">{sealed ? "What the world sees: a private transfer, without the name or the amount." : "What you see: who gets paid, how much and what for."}</p>
        <button type="button" onClick={() => setSealed(!sealed)}>{sealed ? "Open it" : "Seal it"}</button>
      </figcaption>
    </figure>
  );
}
