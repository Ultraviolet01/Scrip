import { REPO } from "./app.tsx";
import { Scene } from "./ship.tsx";

const SEES = [
  ["You", "Everything", "yes"],
  ["The person you pay", "Their own payments", "yes"],
  ["Anyone looking at BNB Chain", "That a private transfer happened", "part"],
  ["Anyone looking at your wallet", "Round top-ups, days ahead of time", "part"],
  ["AnomaPay, while it prepares a payment", "Sender, receiver and amount", "no"],
] as const;

const KEY = [
  ["draw", "Up to your limit", "allowed"],
  ["setLimit", "Owner only", "owner"],
  ["setAgent", "Owner only", "owner"],
  ["setPaused", "Owner only", "owner"],
  ["withdraw", "Owner only", "owner"],
] as const;

export function Landing() {
  return (
    <div className="landing">
      <header className="l-nav">
        <a className="wordmark" href="/">SCRIP</a>
        <nav aria-label="Site"><a href="#how">How it works</a><a href="#privacy">Who sees what</a><a href="#limits">Limits</a><a href={REPO}>GitHub</a><a className="btn" href="/demo">Try the demo</a></nav>
      </header>

      <section className="l-hero">
        <h1 className="serif">Pay your team.<br />Keep it private</h1>
        <div className="l-hero-row">
          <p>Scrip pays your people and suppliers in USDC or USDT on BNB Chain, once or on repeat, without showing the world who got what. You set the limits. It asks you about the rest.</p>
          <div className="buttons"><a className="btn primary" href="/demo">Try the demo</a><a className="btn" href={REPO}>See the code</a></div>
        </div>
      </section>

      <Scene />

      <section className="l-how" id="how">
        <h2 className="serif">How it works</h2>
        <ol>
          <li><span className="serif">1</span><h3>Add people and limits</h3><p>Say who you pay, how much and how often, or open an invoice. Choose how much Scrip may pay without asking.</p></li>
          <li><span className="serif">2</span><h3>Scrip pays on time</h3><p>Each payment goes privately through AnomaPay, at a different hour each day, so your payday does not show.</p></li>
          <li><span className="serif">3</span><h3>You decide the rest</h3><p>New payees, changed amounts, lookalike names and anything over your limit wait for your yes.</p></li>
        </ol>
      </section>

      <section className="l-sees" id="privacy">
        <div><h2 className="serif">Who sees what</h2><p>On an ordinary blockchain, one payment to an employee shows them everyone else’s salary. Here is who can see a payment made with Scrip, including the part that is not perfect.</p></div>
        <dl>{SEES.map(([who, what, how]) => <div key={who}><dt>{who}</dt><dd className={how}>{what}</dd></div>)}</dl>
      </section>

      <section className="l-dark" id="limits">
        <div><h2 className="serif">It can’t take<br />more than you allow</h2><p>Your money stays in a contract you own on BNB Chain. Scrip’s key can take money from it up to your limit, and nothing else. If that key were ever stolen, the loss stops at what Scrip already holds plus that limit, until you pause it.</p></div>
        <div className="keys"><p>What Scrip’s key can do in the contract</p><ul>{KEY.map(([call, who, how]) => <li key={call}><span className="mono">{call}</span><span className={how}>{who}</span></li>)}</ul></div>
      </section>

      <section className="l-cta">
        <h2 className="serif">See a payday nobody else can</h2>
        <div className="buttons"><a className="btn primary" href="/demo">Try the demo</a><a className="btn" href={`${REPO}#readme`}>Run your own</a></div>
        <p>Scrip is new. The demo uses made-up people and money, and no real payment has been sent yet.</p>
      </section>
      <footer className="l-foot"><span>Built for the BNB Chain Privacy Hackathon, on AnomaPay</span><a href={REPO}>Source on GitHub</a></footer>
    </div>
  );
}
