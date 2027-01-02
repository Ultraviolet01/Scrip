// The dashboard around its pages: the cover with the tabs, notices, forms, and keeping the data fresh.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ContractChange } from "@scrip/agent/allowance";
import { NewPayment, PayeeForm } from "./forms.tsx";
import { Logo, Sign } from "./icons.tsx";
import type { Action } from "./model/act.ts";
import type { View } from "./model/view.ts";
import { Activity } from "./pages/activity.tsx";
import { Approvals } from "./pages/approvals.tsx";
import { Overview } from "./pages/overview.tsx";
import { Payments } from "./pages/payments.tsx";
import { Rules } from "./pages/rules.tsx";
import { Settings } from "./pages/settings.tsx";
import { Wallets } from "./pages/wallets.tsx";
import { ago, capital, DeskContext, longDay, useDesk, type Desk } from "./parts.tsx";
import { go, usePath } from "./router.ts";
import { NoServer, SignedOut, signIn, type Source } from "./source.ts";
import { OwnerWallet, type ContractNow, type Found, type Step } from "./wallet.ts";

export const REPO = "https://github.com/Ultraviolet01/scrip";

const PAGES: Record<string, [name: string, page: (q: URLSearchParams) => ReactNode]> = {
  "": ["Overview", () => <Overview />],
  approvals: ["Approvals", (q) => <Approvals selected={q.get("item")} />],
  payments: ["Payments", (q) => <Payments selected={q.get("p")} tab={q.get("show")} />],
  activity: ["Activity", (q) => <Activity key={q.get("q")} query={q.get("q") ?? ""} />],
  rules: ["Rules", () => <Rules />],
  wallets: ["Wallets", (q) => <Wallets adding={q.get("add")} />],
  settings: ["Settings", () => <Settings />],
};

const reason = (e: unknown): string => capital(e instanceof Error && e.message ? e.message : "that did not work.");

/** What the owner's wallet read counts until the agent has looked again. */
function newest(v: View, c: ContractNow | null): View {
  if (!c || c.at <= (v.agent.at ?? 0)) return v;
  const money = { ...v.money };
  for (const t of ["USDC", "USDT"] as const) {
    const m = money[t];
    if (m) money[t] = { ...m, contract: c.held[t], drawable: c.available[t] };
  }
  return { ...v, allowance: c.allowance, money, held: c.held };
}

export function App({ source, base }: { source: Source; base: string }) {
  const [view, setView] = useState<View | null>(null);
  const [read, setRead] = useState<ContractNow | null>(null);
  const [door, setDoor] = useState<"open" | "sign-in" | "no-server">("open");
  const [problem, setProblem] = useState("");
  const [word, setWord] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ kind: "payment" | "payee"; id?: string } | null>(null);
  // An answer that left before a change was saved must not put the old data back.
  const turn = useRef(0);

  /** Shows the right door for someone who is not signed in. Anything else comes back as words. */
  const turnedAway = useCallback((e: unknown): string => {
    if (e instanceof SignedOut) setDoor("sign-in");
    else if (e instanceof NoServer) setDoor("no-server");
    else return reason(e);
    return "";
  }, []);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const [fresh, trouble] = await source.load().then((v) => [v, ""] as const, (e) => [null, turnedAway(e)] as const);
    if (mine !== turn.current) return;
    setProblem(trouble);
    if (!fresh) return;
    setView(fresh);
    setDoor("open");
  }, [source, turnedAway]);

  useEffect(() => {
    void load();
    const again = () => void (!document.hidden && door === "open" && load());
    const timer = setInterval(again, source.every);
    document.addEventListener("visibilitychange", again);
    return () => (clearInterval(timer), document.removeEventListener("visibilitychange", again));
  }, [load, source, door]);

  useEffect(() => {
    const timer = word && setTimeout(() => setWord(null), word.bad ? 8000 : 4000);
    return () => clearTimeout(timer ?? undefined);
  }, [word]);

  const act = useCallback(async (a: Action, done?: string): Promise<string | boolean> => {
    setBusy(true);
    turn.current++;
    try {
      const { view: after, added } = await source.act(a);
      turn.current++;
      setView(after);
      setWord(done ? { text: done, bad: false } : null);
      return added ?? true;
    } catch (e) {
      const text = turnedAway(e);
      if (text) setWord({ text, bad: true });
      return false;
    } finally {
      setBusy(false);
    }
  }, [source, turnedAway]);

  const address = view?.addresses.contract;
  const contract = useCallback(async (c: ContractChange, wallet?: Found, step?: (s: Step) => void): Promise<void> => {
    if (source.demo) {
      source.demo.change(c);
      turn.current++;
      return setView(source.demo.view());
    }
    if (!wallet || !address) throw new Error("There is no wallet to sign this with.");
    setRead(await new OwnerWallet(wallet.provider, address).change(c, step));
  }, [source, address]);

  const look = useCallback(async (wallet: Found, step?: (s: Step) => void): Promise<ContractNow> => {
    if (!address) throw new Error("There is no allowance contract yet.");
    const now = await new OwnerWallet(wallet.provider, address).open(step);
    setRead(now);
    return now;
  }, [address]);

  const desk = useMemo((): Desk | null => view && {
    view: newest(view, read), demo: Boolean(source.demo), base, busy, act, contract, look, refresh: load, say: (text) => setWord({ text, bad: false }),
    ...(source.read ? { read: source.read } : {}), ...(source.alerts ? { alerts: source.alerts } : {}),
    newPayment: (id) => setForm({ kind: "payment", ...(id ? { id } : {}) }), editPayee: (id) => setForm({ kind: "payee", ...(id ? { id } : {}) }),
  }, [view, read, source, base, busy, act, contract, look, load]);

  if (door === "sign-in") return <SignIn onDone={() => { setDoor("open"); void load(); }} />;
  if (door === "no-server") return (
    <Door title="There is no agent here">
      <p>This website shows the demo. To pay people for real, run your own Scrip: your keys and records stay with you.</p>
      <div className="actions"><a className="button main" href="/demo">Try the demo</a><a className="button" href={`${REPO}#readme`}>How to run it</a></div>
    </Door>
  );
  if (!desk) return problem ? <Door title="Scrip is not answering"><p>{problem}</p><div className="actions"><button className="main" onClick={() => void load()}>Try again</button></div></Door> : <p className="opening" role="status">Opening</p>;

  const close = () => setForm(null);
  const tomorrow = () => {
    source.demo!.nextDay();
    turn.current++;
    setView(source.demo!.view());
  };
  return (
    <DeskContext.Provider value={desk}>
      <Cover />
      <main className="page">
        {source.demo && <div className="remark"><p><b>This is the demo:</b> real rules, made-up people and money. Today is {longDay(desk.view.now)}.</p><button className="slim" onClick={tomorrow}>Skip to tomorrow</button></div>}
        {problem && <div className="remark is-bad" role="alert"><p>{problem} What you see may be out of date.</p></div>}
        <Page />
      </main>
      {form?.kind === "payment" && <NewPayment {...(form.id ? { payeeId: form.id } : {})} onClose={close} onAdded={(id) => { close(); go(`${base}/approvals?item=${encodeURIComponent(id)}`); }} />}
      {form?.kind === "payee" && <PayeeForm {...(form.id ? { id: form.id } : {})} onClose={close} />}
      <Word {...(word ?? { text: "", bad: false })} />
    </DeskContext.Provider>
  );
}

/** What just happened. A popover, so that it also shows above an open form. */
function Word({ text, bad }: { text: string; bad: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current!.hidePopover();
    if (text) box.current!.showPopover();
  }, [text]);
  return <div ref={box} className={`word ${bad ? "is-bad" : ""}`} role="status" popover="manual">{text}</div>;
}

function usePage(): [name: string, query: URLSearchParams] {
  const url = new URL(usePath(), location.origin);
  const name = url.pathname.split("/")[2] ?? "";
  return [name in PAGES ? name : "", url.searchParams];
}

function Page() {
  const [name, query] = usePage();
  return PAGES[name]![1](query);
}

/** How the agent is doing, in a few words. */
function health({ agent: a, now }: View): { tone: "good" | "ask" | "bad"; text: string; more: string } {
  const seen = a.at === undefined ? "" : ago(now - a.at);
  if (a.paused) return { tone: "ask", text: "Everything is paused", more: "Nothing is sent until you resume" };
  if (!a.running) return { tone: "bad", text: seen ? "Scrip has stopped" : "Scrip has not started", more: seen ? `Last seen ${seen}` : "Start the agent to begin paying" };
  return a.live ? { tone: "good", text: "Scrip is on", more: `Looked ${seen}` } : { tone: "ask", text: "Only a preview", more: "Scrip looks, but sends nothing" };
}

/** The top of every page: whose Scrip this is, how it is doing, and the tabs. */
function Cover() {
  const { view: v, demo, base, act, busy } = useDesk();
  const [current] = usePage();
  const { tone, text, more } = health(v);
  const { paused } = v.agent;
  const row = useRef<HTMLElement>(null);
  // On a phone the tabs scroll sideways: keep the open one in sight.
  useEffect(() => {
    const nav = row.current!, tab = nav.querySelector<HTMLElement>("[aria-current]");
    if (tab) nav.scrollLeft = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
  }, [current]);
  return (
    <header className="cover">
      <div className="cover-top">
        <a href="/" aria-label="Scrip, home"><Logo /></a>
        <p className="whose"><b>{v.company ?? "Your Scrip"}</b><span>{demo ? "made-up company" : "on BNB Chain"}</span></p>
        <p className={`health is-${tone}`}><b>{text}</b><span>{more}</span></p>
        <button className="stop" disabled={busy} onClick={() => act({ do: "pause", paused: !paused }, paused ? "Payments resumed" : "All payments are paused")}><Sign of={paused ? "go" : "hold"} />{paused ? "Resume payments" : "Pause payments"}</button>
      </div>
      <nav aria-label="Pages" ref={row}>{Object.entries(PAGES).map(([id, [name]]) => {
        const path = id ? `${base}/${id}` : base;
        return (
          <a key={id} href={path} aria-current={id === current ? "page" : undefined} onClick={(e) => { if (!(e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); go(path); } }}>
            {name}{id === "approvals" && v.approvals.length > 0 && <b>{v.approvals.length}</b>}
          </a>
        );
      })}</nav>
    </header>
  );
}

const Door = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="door"><div><a href="/" aria-label="Scrip, home"><Logo /></a><h1>{title}</h1>{children}</div></main>
);

function SignIn({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [state, setState] = useState<{ busy: boolean; wrong: string }>({ busy: false, wrong: "" });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setState({ busy: true, wrong: "" });
    signIn(password).then(onDone, (x) => setState({ busy: false, wrong: reason(x) }));
  };
  return (
    <Door title="Sign in">
      <form onSubmit={submit}>
        <label className="ask-for"><span>Password</span><input id="password" type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <p className="is-wrong" role="alert">{state.wrong}</p>
        <button className="main" disabled={state.busy}>{state.busy ? "Checking" : "Sign in"}</button>
      </form>
    </Door>
  );
}
