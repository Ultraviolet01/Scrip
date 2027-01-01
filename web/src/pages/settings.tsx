import { useState, type ReactNode } from "react";
import { Alerts } from "../alerts.tsx";
import { exportCsv } from "../export.ts";
import { Arrow } from "../icons.tsx";
import { ago, CopyButton, count, cut, Head, Pill, useDesk } from "../parts.tsx";
import { signOut } from "../source.ts";
import { savedTheme, setTheme, THEMES, type Theme } from "../theme.ts";

export function Settings() {
  const { view: v, demo } = useDesk();
  return (
    <>
      <Head title="Settings" sub="Your company, this screen, alerts and sign-in. Spending limits are under Rules." />
      <div className="settings">
        <div className="stack"><Company /><Appearance /></div>
        <div className="stack"><Account /><Data /></div>
      </div>
      <Alerts />
      <section className="card pad connections">
        <h2>Connections</h2>
        <p className="sub">{demo ? "Made up for the demo" : "What this Scrip uses. These are set where Scrip runs, not here."}</p>
        <dl className="facts">
          <Line name="Agent" value={v.agent.at === undefined ? "Has not run yet" : `Last checked ${ago(v.now - v.agent.at)}`}>{v.agent.paused ? <Pill tone="warn">Paused</Pill> : !v.agent.running ? <Pill tone="bad">Not running</Pill> : v.agent.live ? <Pill tone="good">Running</Pill> : <Pill tone="quiet">Preview only</Pill>}</Line>
          <Line name="Private Pay Address" value={demo ? "Made up" : cut(v.addresses.pay, 10, 8)} mono={!demo}>{!demo && <CopyButton text={v.addresses.pay} />}</Line>
          <Line name="Scrip's wallet on BNB Chain" value={demo ? "Made up" : cut(v.addresses.wallet, 8, 6)} mono={!demo}>{!demo && <><CopyButton text={v.addresses.wallet} /><OnChain address={v.addresses.wallet} /></>}</Line>
          <Line name="Allowance contract" value={demo ? "Made up" : v.addresses.contract ? cut(v.addresses.contract, 8, 6) : "Not set up yet"} mono={!demo && Boolean(v.addresses.contract)}>{!demo && v.addresses.contract && <><CopyButton text={v.addresses.contract} /><OnChain address={v.addresses.contract} /></>}</Line>
          <Line name="Invoice photos read by Claude" value={v.claude ? "Each one is sent only after you agree" : "Invoices with text are read in your browser"}>{v.claude ? <Pill tone="good">On</Pill> : <Pill tone="quiet">Off</Pill>}</Line>
        </dl>
      </section>
    </>
  );
}

const Line = ({ name, value, mono, children }: { name: string; value: string; mono?: boolean; children?: ReactNode }) => (
  <div><dt>{name}</dt><dd className={mono ? "mono" : ""}>{value}</dd><dd className="does">{children}</dd></div>
);

const OnChain = ({ address }: { address: string }) => <a className="btn sm" href={`https://bscscan.com/address/${address}`} target="_blank" rel="noreferrer">View<Arrow size={14} /></a>;

function Company() {
  const { view: v, act, busy } = useDesk();
  // Only what was typed is kept here, so a refresh never overwrites it.
  const [typed, setTyped] = useState<string>();
  const name = typed ?? v.company ?? "";
  const changed = name.trim() !== (v.company ?? "");
  return (
    <form className="card pad" onSubmit={(e) => { e.preventDefault(); void act({ do: "company", name }, "Company name saved").then((ok) => ok && setTyped(undefined)); }}>
      <h2>Company name</h2>
      <p className="sub">Shown in the menu. Only you see it: it is never sent with a payment or an alert.</p>
      <div className="in-line">
        <input id="company" aria-label="Company name" maxLength={40} placeholder="Your Scrip" value={name} onChange={(e) => setTyped(e.target.value)} />
        <button className="btn primary" disabled={busy || !changed}>Save</button>
      </div>
    </form>
  );
}

function Appearance() {
  const [theme, pick] = useState<Theme>(savedTheme);
  return (
    <section className="card pad">
      <h2>Appearance</h2>
      <p className="sub">For this browser only</p>
      <div className="seg" role="group" aria-label="Appearance">
        {THEMES.map(([id, label]) => <button key={id} type="button" className={theme === id ? "on" : ""} aria-pressed={theme === id} onClick={() => { setTheme(id); pick(id); }}>{label}</button>)}
      </div>
    </section>
  );
}

function Account() {
  const { demo } = useDesk();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const leave = async (everywhere: boolean) => {
    setBusy(true);
    setProblem("");
    try {
      await signOut(everywhere);
      location.reload();
    } catch (e) {
      // Saying nothing would leave someone thinking a shared computer is safe.
      setProblem(`You are still signed in. ${e instanceof Error ? e.message : ""}`);
      setBusy(false);
    }
  };
  return (
    <section className="card pad">
      <h2>Sign-in</h2>
      {demo ? <p className="sub">The demo has no sign-in. Your own Scrip asks for a password, because whoever has it can approve payments.</p> : (
        <>
          <p className="sub">You are signed out after 12 hours. To change the password, change SCRIP_PASSWORD where the dashboard runs and restart it. That signs everyone out.</p>
          <div className="buttons">
            <button className="btn" disabled={busy} onClick={() => void leave(false)}>Sign out</button>
            <button className="btn" disabled={busy} onClick={() => void leave(true)}>Sign out on every device</button>
          </div>
          {problem && <p className="warning" role="alert">{problem}</p>}
        </>
      )}
    </section>
  );
}

function Data() {
  const { view: v, demo } = useDesk();
  return (
    <section className="card pad">
      <h2>Your data</h2>
      <p className="sub">{demo ? "The demo forgets everything when you close it." : "Payees, payments and settings are kept encrypted on the computer that runs Scrip. An exported file is not encrypted, so keep it somewhere safe."}</p>
      <div className="buttons"><button className="btn" disabled={!v.history.length} onClick={() => exportCsv(v.history)}>Export activity</button></div>
      <small>{v.history.length ? `${count(v.history.length, "line")}, as a CSV file for a spreadsheet` : "Nothing to export yet"}</small>
    </section>
  );
}
