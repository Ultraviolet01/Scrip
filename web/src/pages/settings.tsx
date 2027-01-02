import { useState, type ReactNode } from "react";
import { Alerts } from "../alerts.tsx";
import { exportCsv } from "../export.ts";
import { ago, CopyButton, count, cut, OnChain, Pick, Sheet, Stamp, Title, useDesk } from "../parts.tsx";
import { signOut } from "../source.ts";
import { savedTheme, setTheme, THEMES, type Theme } from "../theme.ts";

export function Settings() {
  return (
    <>
      <Title text="Settings">Your company, this screen, alerts and sign-in. What Scrip may spend is under Rules.</Title>
      <Sheet className="settings">
        <Company />
        <Colours />
        <Records />
        <Access />
      </Sheet>
      <Alerts />
      <Behind />
    </>
  );
}

const Setting = ({ name, text, children }: { name: string; text: ReactNode; children?: ReactNode }) => <div className="setting"><h2>{name}</h2><p>{text}</p>{children && <div>{children}</div>}</div>;

function Company() {
  const { view: { company = "" }, act, busy } = useDesk();
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? company;
  const save = async () => void ((await act({ do: "company", name }, "Company name saved")) && setTyped(null));
  return (
    <Setting name="Company name" text="Shown at the top. Only you see it: it is never sent with a payment or an alert.">
      <form className="beside" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input id="company" aria-label="Company name" maxLength={40} placeholder="Your Scrip" value={name} onChange={(e) => setTyped(e.target.value)} />
        <button disabled={busy || name.trim() === company}>Save</button>
      </form>
    </Setting>
  );
}

function Colours() {
  const [theme, setPicked] = useState<Theme>(savedTheme);
  return <Setting name="Appearance" text="For this browser only."><Pick label="Appearance" options={THEMES} value={theme} onPick={(t) => (setTheme(t), setPicked(t))} /></Setting>;
}

function Records() {
  const { view: { history }, demo } = useDesk();
  return (
    <Setting name="Your records" text={demo ? "The demo forgets everything when you close it." : "Kept encrypted on the computer that runs Scrip. A file you save from here is not encrypted, so mind where you keep it."}>
      <button disabled={!history.length} onClick={() => exportCsv(history)}>Save {history.length ? count(history.length, "line") : "nothing"} as CSV</button>
    </Setting>
  );
}

function Access() {
  const { demo } = useDesk();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const leave = (everywhere: boolean) => {
    setBusy(true);
    signOut(everywhere).then(() => location.reload(), (e) => {
      // Saying nothing would leave someone thinking a shared computer is safe.
      setProblem(`You are still signed in. ${e instanceof Error ? e.message : ""}`);
      setBusy(false);
    });
  };
  if (demo) return <Setting name="Sign-in" text="The demo has none. Your own Scrip asks for a password, because whoever has it can approve payments." />;
  return (
    <Setting name="Sign-in" text="You are signed out after 12 hours. To change the password, change SCRIP_PASSWORD where the dashboard runs and restart it. That signs everyone out.">
      <div className="actions"><button disabled={busy} onClick={() => leave(false)}>Sign out</button><button disabled={busy} onClick={() => leave(true)}>Sign out on every device</button></div>
      {problem && <p className="is-wrong" role="alert">{problem}</p>}
    </Setting>
  );
}

/** What this Scrip runs on. It is set where Scrip runs, so here it can only be looked at. */
function Behind() {
  const { view: v, demo } = useDesk();
  const { agent, addresses: a } = v;
  const state = agent.paused ? <Stamp tone="ask">Paused</Stamp> : !agent.running ? <Stamp tone="bad">Stopped</Stamp> : agent.live ? <Stamp tone="good">On</Stamp> : <Stamp tone="dull">Preview only</Stamp>;
  const address = (text: string | undefined, chain = true) => (demo ? "Made up" : text ? <span className="actions"><code>{cut(text, 10, 8)}</code><CopyButton text={text} />{chain && <OnChain path={`address/${text}`} />}</span> : "Not set up yet");
  const lines: [string, ReactNode][] = [
    ["Agent", <span className="actions">{state}{agent.at === undefined ? "has not run yet" : `looked ${ago(v.now - agent.at)}`}</span>],
    ["Private Pay Address", address(a.pay, false)],
    ["Scrip's wallet", address(a.wallet)],
    ["Allowance contract", address(a.contract)],
    ["Invoice photos", v.claude ? "Claude can read them, each one only after you agree" : "Not read. Invoices with text are read in your browser"],
  ];
  return <Sheet title="Behind this page" note={demo ? "Made up for the demo" : "Set where Scrip runs, not here"}><dl className="facts">{lines.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></Sheet>;
}
