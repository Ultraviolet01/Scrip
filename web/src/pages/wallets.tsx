import { useState } from "react";
import { totalOf, type View } from "../model/view.ts";
import { amount, CopyButton, cut, day, exact, Head, Money, Pill, short, StatusPill, type Tone, useDesk } from "../parts.tsx";
import { go } from "../router.ts";

/** The three places money can be, in the token the page shows. */
export function walletCards(v: View): { id: string; name: string; tag: string; amount: bigint; note: string; pill: string; tone: Tone; address?: string }[] {
  const m = v.money[v.token];
  const lowGas = v.gas !== undefined && v.gas < 2n * 10n ** 14n;
  return [
    { id: "private", name: "Private balance", tag: "AnomaPay", amount: m?.private ?? 0n, address: v.addresses.pay, note: m?.settling ? "A payment is on its way; its change comes back after" : m && m.arriving > 0n ? `${short(m.arriving)} more on its way` : "What people are paid from", pill: "Hidden", tone: "good" },
    { id: "contract", name: "Allowance", tag: "BNB Chain", amount: m?.contract ?? 0n, ...(v.addresses.contract ? { address: v.addresses.contract } : {}), note: v.addresses.contract ? `Scrip may take ${short(m?.drawable ?? 0n)} now` : "Not set up yet", pill: v.addresses.contract ? "Public, limited" : "Not set up", tone: "quiet" },
    { id: "wallet", name: "Scrip's wallet", tag: "BNB Chain", amount: m?.wallet ?? 0n, address: v.addresses.wallet, note: v.gas === undefined ? "Money passes through here" : `${amount(v.gas, 4)} BNB for network fees`, pill: lowGas ? "Low on BNB" : "Public", tone: lowGas ? "warn" : "quiet" },
  ];
}

const ABOUT: Record<string, string> = {
  private: "Money here is hidden. Scrip moves it in ahead of time and in round amounts, so the size of your payroll does not show on chain.",
  contract: "A contract on BNB Chain that holds your money and lets Scrip take only up to your limit. You can pause it or take everything back with your own wallet, at any time.",
  wallet: "An ordinary BNB Chain wallet that Scrip controls. Anyone can see its balance. It needs a little BNB for network fees.",
};
const RECEIVE: Record<string, string> = {
  private: "To add private money, send USDC or USDT to this Pay Address from AnomaPay.",
  contract: "To add money, send USDC or USDT on BNB Chain to this address.",
  wallet: "Send only USDC, USDT or BNB, and only on BNB Chain.",
};

export function Wallets({ selected }: { selected: string | null }) {
  const { view: v, demo, base } = useDesk();
  const [showAddress, setShowAddress] = useState(false);
  const cards = walletCards(v);
  const w = cards.find((c) => c.id === selected) ?? cards[0]!;
  const m = v.money[v.token];
  const other = v.token === "USDC" ? "USDT" : "USDC";
  let after = totalOf(m);
  return (
    <>
      <Head title="Wallets" sub="Where your money is, and who can see it" />
      <section className="card strip">
        <div><span>All your money</span><Money n={v.known ? v.total : undefined} token={totalOf(v.money[other]) > 0n ? "USDC and USDT" : v.token} className="mid" /><small>{totalOf(v.money[other]) > 0n ? `${short(totalOf(v.money[other]))} of it in ${other}` : "In three places"}</small></div>
        <div><span>Private now</span><Money n={m?.private} token={v.token} className="mid" /><small>Ready to send</small></div>
        <div><span>Runs out</span><div className="serif mid">{v.short ? day(v.short.on) : v.known ? "Not soon" : "?"}</div><small className={v.short ? "warn-t" : ""}>{v.short ? `${short(v.short.missing)} ${v.short.token} missing by ${day(v.forecast.at(-1)!.day)}` : v.known ? "Covered for 14 days" : "Balances not read yet"}</small></div>
        <div><span>For network fees</span><div className="serif num mid">{v.gas === undefined ? "?" : amount(v.gas, 4)}<small>BNB</small></div><small>In Scrip's wallet</small></div>
      </section>

      <div className="wallets">
        <div className="stack">{cards.map((c) => (
          <button key={c.id} className={`card pad wallet row ${c.id === w.id ? "on" : ""}`} aria-pressed={c.id === w.id} onClick={() => { setShowAddress(false); go(`${base}/wallets?w=${c.id}`); }}>
            <span className="wallet-top"><b>{c.name}</b><span className="tag">{c.tag}</span></span>
            {c.address && <span className="mono">{demo ? "made up for the demo" : cut(c.address, 8, 6)}</span>}
            <Money n={v.known ? c.amount : undefined} token={v.token} className="mid" />
            <span className="wallet-foot"><span className="small">{c.note}</span><Pill tone={c.tone}>{c.pill}</Pill></span>
          </button>
        ))}</div>

        <section className="card pad detail">
          <div className="card-head">
            <h2 className="name">{w.name}<span className="tag">{w.tag}</span></h2>
            {w.address && <button className="btn" aria-expanded={showAddress} onClick={() => setShowAddress(!showAddress)}>{showAddress ? "Hide address" : "Add money"}</button>}
          </div>
          <Money n={v.known ? w.amount : undefined} token={v.token} className="huge" />
          <p className="body">{ABOUT[w.id]}</p>
          {showAddress && w.address && (
            <div className="address">
              {demo ? <p>This is the demo, so there is no real address here. In your own Scrip, you would see it and could copy it.</p> : <><p>{RECEIVE[w.id]}</p><code>{w.address}</code><CopyButton text={w.address} label="Copy address" /></>}
            </div>
          )}

          <div className="sec"><h3>Next 14 days</h3><span>All {v.token} left after</span></div>
          <table className="table lines">
            <tbody>
              <tr><td className="quiet-t">Today</td><td>What you have</td><td></td><td className="r num">{v.known ? amount(after) : "?"}</td></tr>
              {v.upcoming.filter((u) => u.token === v.token && !["sending", "paused", "blocked"].includes(u.status)).map((u) => {
                after -= u.amount;
                return (
                  <tr key={u.ref}>
                    <td className="quiet-t nowrap">{day(u.due)}</td>
                    <td><span className="with-pill">{u.who}<StatusPill status={u.status} short={u.short} /></span></td>
                    <td className="r num quiet-t">−{exact(u.amount)}</td>
                    <td className={`r num ${v.known && after < 0n ? "bad-t" : ""}`}>{v.known ? amount(after) : "?"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {v.short && (
            <div className="callout">
              <div><b>Money runs out on {day(v.short.on)}</b><span>Add {short(v.short.missing)} {v.short.token} or more before then. Scrip never pays part of a bill: it waits until the whole amount is there.</span></div>
              {w.id !== "contract" && v.addresses.contract && <button className="btn primary" onClick={() => { go(`${base}/wallets?w=contract`); setShowAddress(true); }}>Add money</button>}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
