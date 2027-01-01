// The dashboard around its pages: sidebar, notices, forms, and keeping the data fresh.

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type FormEvent } from "react";
import { Calendar, Grid, Inbox, List, Pause, Play, Sliders, Wallet } from "./icons.tsx";
import { NewPayment, PayeeForm } from "./forms.tsx";
import type { Action } from "./model/act.ts";
import type { View } from "./model/view.ts";
import { Activity } from "./pages/activity.tsx";
import { Approvals } from "./pages/approvals.tsx";
import { Overview } from "./pages/overview.tsx";
import { Payments } from "./pages/payments.tsx";
import { Rules } from "./pages/rules.tsx";
import { Wallets } from "./pages/wallets.tsx";
import { ago, cut, DeskContext, longDay, useDesk, type Desk } from "./parts.tsx";
import { go, usePath } from "./router.ts";
import { NoServer, SignedOut, signIn, signOut, type Source } from "./source.ts";

const PAGES: [string, string, ComponentType][] = [["", "Overview", Grid], ["approvals", "Approvals", Inbox], ["payments", "Payments", Calendar], ["activity", "Activity", List], ["rules", "Rules", Sliders], ["wallets", "Wallets", Wallet]];
export const REPO = "https://github.com/Ultraviolet01/scrip";

/** On a phone the pages scroll sideways: keep the open one visible. */
const inView = (link: HTMLAnchorElement | null) => {
  const nav = link?.parentElement;
  if (link && nav && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = link.offsetLeft - nav.offsetLeft - 16;
};

export function App({ source, base }: { source: Source; base: string }) {
  const [view, setView] = useState<View | null>(null);
  const [gate, setGate] = useState<"" | "sign-in" | "no-server">("");
  const [problem, setProblem] = useState("");
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ kind: "payment" | "payee"; id?: string } | null>(null);
  // An answer that left before a change was saved must not put the old data back.
  const turn = useRef(0);

  const failed = useCallback((e: unknown): string => {
    if (e instanceof SignedOut) return setGate("sign-in"), "";
    if (e instanceof NoServer) return setGate("no-server"), "";
    return e instanceof Error ? e.message : "That did not work.";
  }, []);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const fresh = await source.load();
      if (mine !== turn.current) return;
      setView(fresh);
      setGate("");
      setProblem("");
    } catch (e) {
      if (mine === turn.current) setProblem(failed(e));
    }
  }, [source, failed]);

  useEffect(() => {
    void load();
    const look = () => void (document.hidden || gate || load());
    const t = setInterval(look, source.every);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [load, source, gate]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.bad ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const act = useCallback(async (a: Action, done?: string): Promise<string | boolean> => {
    setBusy(true);
    turn.current++;
    try {
      const r = await source.act(a);
      turn.current++;
      setView(r.view);
      setToast(done ? { text: done, bad: false } : null);
      return r.added ?? true;
    } catch (e) {
      const text = failed(e);
      if (text) setToast({ text: text.charAt(0).toUpperCase() + text.slice(1), bad: true });
      return false;
    } finally {
      setBusy(false);
    }
  }, [source, failed]);

  const say = useCallback((text: string) => setToast({ text, bad: false }), []);
  const desk = useMemo((): Desk | null => view && { view, demo: Boolean(source.demo), base, busy, act, refresh: load, say, ...(source.read ? { read: source.read } : {}), ...(source.alerts ? { alerts: source.alerts } : {}), newPayment: (id) => setForm({ kind: "payment", ...(id ? { id } : {}) }), editPayee: (id) => setForm({ kind: "payee", ...(id ? { id } : {}) }) }, [view, source, base, busy, act, load, say]);

  if (gate === "sign-in") return <SignIn onDone={() => { setGate(""); void load(); }} />;
  if (gate === "no-server") return <Gate title="There is no agent here"><p>This website shows the demo. To pay people for real, run your own Scrip: your keys and records stay with you.</p><div className="buttons"><a className="btn primary" href="/demo">Try the demo</a><a className="btn" href={`${REPO}#readme`}>How to run it</a></div></Gate>;
  if (!desk) return problem ? <Gate title="Scrip is not answering"><p>{problem}</p><button className="btn primary" onClick={() => void load()}>Try again</button></Gate> : <div className="loading" role="status">Loading</div>;

  const close = () => setForm(null);
  return (
    <DeskContext.Provider value={desk}>
      <div className="app">
        <Sidebar />
        <main className="main">
          {source.demo && (
            <div className="banner">
              <span><b>Demo.</b> Made-up people and money, real rules. It is {longDay(desk.view.now)} here.</span>
              <button className="btn sm" onClick={() => { source.demo!.nextDay(); turn.current++; setView(source.demo!.view()); }}>Skip to tomorrow</button>
            </div>
          )}
          {problem && <div className="banner bad"><span>{problem} What you see may be out of date.</span></div>}
          <Page />
        </main>
      </div>
      {form?.kind === "payment" && <NewPayment {...(form.id ? { payeeId: form.id } : {})} onClose={close} onAdded={(id) => { close(); go(`${base}/approvals?item=${encodeURIComponent(id)}`); }} />}
      {form?.kind === "payee" && <PayeeForm {...(form.id ? { id: form.id } : {})} onClose={close} />}
      <div className={`toast ${toast ? "on" : ""} ${toast?.bad ? "bad" : ""}`} role="status" popover="manual" ref={(el) => { if (el?.isConnected) { el.hidePopover(); if (toast) el.showPopover(); } }}>{toast?.text}</div>
    </DeskContext.Provider>
  );
}

function usePage(): { name: string; query: URLSearchParams } {
  const [path, search] = usePath().split("?");
  return { name: path!.split("/")[2] ?? "", query: new URLSearchParams(search) };
}

function Page() {
  const { name, query } = usePage();
  switch (name) {
    case "approvals": return <Approvals selected={query.get("item")} />;
    case "payments": return <Payments selected={query.get("p")} />;
    case "activity": return <Activity key={query.get("q") ?? ""} query={query.get("q") ?? ""} />;
    case "rules": return <Rules />;
    case "wallets": return <Wallets selected={query.get("w")} />;
    default: return <Overview />;
  }
}

function Sidebar() {
  const { view: v, demo, base, act, busy } = useDesk();
  const { name } = usePage();
  const { at, live, running, paused } = v.agent;
  const status = paused ? ["stop", "Payments are paused", "Nothing is sent until you resume"]
    : running && live ? ["live", "Scrip is running", `Checked ${ago(v.now - at!)}`]
    : running ? ["wait", "Preview only", "Scrip is looking but sends nothing"]
    : ["stop", at ? "Scrip is not running" : "Scrip has not started", at ? `Last seen ${ago(v.now - at)}` : "Start the agent to begin paying"];
  return (
    <aside className="sidebar">
      <a className="wordmark" href="/">SCRIP</a>
      <div className="company">
        <span><b>{demo ? "Kora Supply Group" : "Your Scrip"}</b><span className="tag">{demo ? "Demo" : "BNB Chain"}</span></span>
        <span className="mono">{demo ? "made-up company" : cut(v.addresses.wallet, 8, 6)}</span>
      </div>
      <nav aria-label="Pages">{PAGES.map(([id, label, Icon]) => (
        <a key={id} ref={name === id ? inView : undefined} href={`${base}${id ? `/${id}` : ""}`} aria-current={name === id ? "page" : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(`${base}${id ? `/${id}` : ""}`); }}>
          <Icon />{label}{id === "approvals" && v.approvals.length > 0 && <span className="count">{v.approvals.length}</span>}
        </a>
      ))}</nav>
      <div className="status">
        <b><i className={`dot ${status[0]}`} />{status[1]}</b>
        <p>{status[2]}</p>
        <button className="btn dark-btn" disabled={busy} onClick={() => act({ do: "pause", paused: !paused }, paused ? "Payments resumed" : "All payments are paused")}>{paused ? <Play size={14} /> : <Pause size={14} />}{paused ? "Resume payments" : "Pause all payments"}</button>
      </div>
      {!demo && <button className="btn text sign-out" onClick={() => void signOut().finally(() => location.reload())}>Sign out</button>}
    </aside>
  );
}

const Gate = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <main className="gate"><div className="card"><a className="wordmark" href="/">SCRIP</a><h1 className="serif">{title}</h1>{children}</div></main>
);

function SignIn({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await signIn(password);
      onDone();
    } catch (x) {
      setError(x instanceof Error && x.message ? x.message : "That did not work.");
      setBusy(false);
    }
  };
  return (
    <Gate title="Sign in">
      <form onSubmit={submit}>
        <label className="field"><span>Password</span><input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /><small className="bad-t" role="alert">{error.charAt(0).toUpperCase() + error.slice(1)}</small></label>
        <button className="btn primary wide" disabled={busy}>{busy ? "Checking" : "Sign in"}</button>
      </form>
    </Gate>
  );
}
