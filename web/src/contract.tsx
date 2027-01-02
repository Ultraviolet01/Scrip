// The owner's controls over the allowance contract. Each one is a question for the owner's own
// wallet: this page cannot answer it, and neither can Scrip's server.

import { useCallback, useEffect, useState } from "react";
import { isOver, lastDay, sameAddress, span, type ContractChange } from "@scrip/agent/allowance";
import type { AllowanceLimit } from "@scrip/agent/records";
import { toDay, type Token } from "@scrip/core";
import { money } from "./model/act.ts";
import { Sign } from "./icons.tsx";
import { Amount, capital, cut, day, Over, plain, Sheet, short, Stamp, useDesk } from "./parts.tsx";
import { findWallets, type Found, type Step } from "./wallet.ts";

const DAY = 86_400;
const USUAL = [DAY, 7 * DAY, 30 * DAY];
type Question = { ask: "limit"; token: Token } | { ask: "lock" | "key" | "take back" };

const STEPS: Record<Step, string> = {
  connect: "Your wallet may ask you to let this page see your account.",
  sign: "Check the change in your wallet, then confirm it there.",
  wait: "Signed. Waiting for BNB Chain to confirm it.",
};

/** What the contract enforces, whatever happens to Scrip. */
export function ContractRules() {
  const { view: v, demo } = useDesk();
  const [question, setQuestion] = useState<Question | null>(null);
  const a = v.allowance;
  const note = "These limits sit in your contract on BNB Chain, so they hold even if someone breaks into Scrip.";
  if (!v.addresses.contract) return <Sheet title="What the contract allows" note={note}><p className="nothing">You have no allowance contract yet. Until then, Scrip can only use what you put in its own wallet.</p></Sheet>;
  const known = !a || demo || sameAddress(a.agent, v.addresses.wallet);
  return (
    <Sheet title="What the contract allows" note={note} className={a?.locked ? "is-locked" : ""}>
      {a ? (
        <dl className="clauses">
          {(["USDC", "USDT"] as const).map((t) => <LimitLine key={t} token={t} limit={a.limits[t]} onChange={() => setQuestion({ ask: "limit", token: t })} />)}
          <div>
            <dt>Lock</dt>
            <dd><b>{a.locked ? "Locked" : "Open"}</b><span>{a.locked ? "Scrip can take nothing, whatever the limits say." : "A lock stops Scrip's key at once, even in the hands of a thief."}</span></dd>
            <dd><button onClick={() => setQuestion({ ask: "lock" })}>{a.locked ? "Unlock" : "Lock it"}</button></dd>
          </div>
          <div>
            <dt>Scrip's key</dt>
            <dd><b>{demo ? "This Scrip" : known ? <>This Scrip, <code>{cut(a.agent)}</code></> : BigInt(a.agent) === 0n ? "Nobody" : <>Another key, <code>{cut(a.agent)}</code></>}</b><span>{known ? "The only one that may take money, up to the limits." : "This Scrip cannot take money from your contract."}</span></dd>
            <dd>{!known && <button className="main" onClick={() => setQuestion({ ask: "key" })}>Let this Scrip in</button>}</dd>
          </div>
        </dl>
      ) : <div className="nothing"><p>Scrip has not read the contract yet. You can still change it with your own wallet.</p><div className="actions"><button onClick={() => setQuestion({ ask: "limit", token: "USDC" })}>Set a limit</button><button onClick={() => setQuestion({ ask: "lock" })}>Lock it</button></div></div>}
      <p className="sealed"><Sign of="sealed" />{demo ? "In your own Scrip, every change here opens your own wallet, and only it can sign." : <span>Only the wallet that owns the contract can change this{a && <>: <code>{cut(a.owner, 8, 6)}</code></>}. Scrip cannot.</span>}</p>
      {question && <AskOwner question={question} onClose={() => setQuestion(null)} />}
    </Sheet>
  );
}

function LimitLine({ token, limit, onChange }: { token: Token; limit: AllowanceLimit; onChange: () => void }) {
  const { view: v } = useDesk();
  const over = isOver(limit, v.now), none = limit.cap === 0n;
  const left = v.money[token]?.drawable;
  return (
    <div>
      <dt>{token}</dt>
      <dd>
        <b>{none ? "Nothing" : `Up to ${short(limit.cap)} in any ${span(limit.window)}`}</b>
        <span>{none ? `Scrip can take no ${token}.` : over ? <Stamp tone="bad">Ended on {day(lastDay(limit.until))}</Stamp> : `${left === undefined ? "" : `${short(left)} can be taken now. `}${limit.until ? `Ends after ${day(lastDay(limit.until))}.` : "No end date."}`}</span>
      </dd>
      <dd><button onClick={onChange}>{none ? "Set a limit" : "Change"}</button></dd>
    </div>
  );
}

/** The button that takes money out of the contract, for the Wallets page. */
export function TakeBack() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Take money back</button>{open && <AskOwner question={{ ask: "take back" }} onClose={() => setOpen(false)} />}</>;
}

/** Asks for the details, and then for a signature. */
function AskOwner({ question: q, onClose }: { question: Question; onClose: () => void }) {
  const { view: v, demo, contract, look: readNow, say } = useDesk();
  const a = v.allowance, old = q.ask === "limit" ? a?.limits[q.token] : undefined, today = toDay(v.now);
  const [token, setToken] = useState<Token>(q.ask === "limit" ? q.token : v.token);
  const [sum, setSum] = useState(q.ask === "limit" && old?.cap ? plain(old.cap) : "");
  const [window, setWindow] = useState(old?.cap ? old.window : 7 * DAY);
  const [last, setLast] = useState(old?.until && !isOver(old, v.now) ? lastDay(old.until) : "");
  const [wallets, setWallets] = useState<Found[] | null>(demo ? [] : null);
  const [chosen, setChosen] = useState(0);
  const [step, setStep] = useState<Step | null>(null);
  const [problem, setProblem] = useState("");
  const search = useCallback(() => void findWallets().then(setWallets), []);
  useEffect(() => void (demo || search()), [demo, search]);

  const change = (): ContractChange => {
    switch (q.ask) {
      case "limit": return { do: "limit", token: q.token, limit: { cap: money(sum, "the limit"), window, until: last ? Date.parse(`${last}T00:00:00Z`) / 1000 + DAY : 0 } };
      case "lock": return { do: "lock", locked: !a?.locked };
      case "key": return { do: "key", agent: v.addresses.wallet };
      case "take back": return { do: "take back", token, amount: money(sum) };
    }
  };
  const submit = async () => {
    setProblem("");
    try {
      await contract(change(), wallets?.[chosen], setStep);
      say({ limit: "The contract has the new limit", lock: a?.locked ? "The contract is open again" : "The contract is locked", key: "This Scrip can now take money, up to your limits", "take back": demo ? "Taken out of the contract" : "The money is back in your wallet" }[q.ask]);
      onClose();
    } catch (e) {
      setProblem(capital(e instanceof Error ? e.message : "That did not work."));
      setStep(null);
    }
  };

  const type = (s: string) => { setSum(s); setProblem(""); };
  const held = v.money[token]?.contract ?? v.held?.[token];
  // Scrip may not have been able to count the money, and that is no reason to leave any behind.
  const all = async () => {
    if (held !== undefined) return setSum(plain(held));
    setProblem("");
    try {
      setSum(plain((await readNow(wallets![chosen]!, setStep)).held[token]));
    } catch (e) {
      setProblem(capital(e instanceof Error ? e.message : "That did not work."));
    }
    setStep(null);
  };
  const words = {
    limit: { title: `How much ${token} Scrip may take`, button: "Set this limit" },
    lock: a?.locked ? { title: "Unlock the contract?", button: "Unlock" } : { title: "Lock the contract?", button: "Lock it" },
    key: { title: "Let this Scrip take money?", button: "Let it in" },
    "take back": { title: "Take money back", button: "Take it back" },
  }[q.ask];
  const wallet = wallets?.[chosen];
  return (
    <Over title={words.title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {q.ask === "limit" && (
          <>
            <p>Scrip takes money from the contract a few days before a payment needs it. Most of your payments in one such period should fit under this.</p>
            <div className="pair">
              <label className="ask-for"><span>Up to</span><Amount id="cap" value={sum} unit={token} onType={type} autoFocus /></label>
              <label className="ask-for"><span>In any</span><select id="window" value={window} onChange={(e) => setWindow(Number(e.target.value))}>{[...new Set([...USUAL, window])].sort((x, y) => x - y).map((w) => <option key={w} value={w}>{span(w)}</option>)}</select></label>
            </div>
            <label className="ask-for"><span>Last day, if you want one</span><input id="until" type="date" min={today} value={last} onChange={(e) => setLast(e.target.value)} /><small>After that day, in UTC, Scrip can take nothing until you set a new limit.</small></label>
            {old && old.cap > 0n && <p className="small">What Scrip already took still counts, so a new limit never hands it out twice.</p>}
          </>
        )}
        {q.ask === "lock" && <p>{a?.locked ? "Scrip will be able to take money from the contract again, up to your limits." : "Scrip's key can then take nothing from the contract until you unlock it. What is already in the private balance still pays people: to stop that too, pause payments."}</p>}
        {q.ask === "key" && <p>Your contract will give money only to this Scrip, <code>{cut(v.addresses.wallet, 8, 6)}</code>, and no longer to the key it obeys now. Your limits stay the same.</p>}
        {q.ask === "take back" && (
          <>
            <p>It goes to the wallet that owns the contract, and can go nowhere else.{held !== undefined && ` There is ${short(held)} ${token} in the contract.`}</p>
            <div className="pair">
              <label className="ask-for"><span>How much</span><Amount id="back" value={sum} unit={token} onType={type} autoFocus /></label>
              <label className="ask-for"><span>Which</span><select id="which" value={token} onChange={(e) => { setToken(e.target.value as Token); setSum(""); }}><option>USDC</option><option>USDT</option></select></label>
            </div>
            {held !== 0n && (held !== undefined || wallets?.[chosen]) && <button type="button" className="slim" disabled={step !== null} onClick={() => void all()}>All of it</button>}
          </>
        )}

        {!demo && wallets && wallets.length > 1 && <label className="ask-for"><span>Sign with</span><select id="wallet" value={chosen} disabled={step !== null} onChange={(e) => setChosen(Number(e.target.value))}>{wallets.map((w, i) => <option key={i} value={i}>{w.name}</option>)}</select></label>}
        {!demo && wallets?.length === 0 && <p className="caution">This browser has no wallet. Open this page where the wallet that owns the contract is, such as a browser with MetaMask, or the browser inside your wallet's phone app. <button type="button" className="link" onClick={search}>Look again</button></p>}
        {problem && <p className="caution is-bad" role="alert">{problem}</p>}
        <footer>
          <p role="status">{step ? STEPS[step] : demo ? "In the demo this happens at once. In your own Scrip, your wallet signs it." : wallet ? "Your wallet shows the change before you sign. BNB Chain takes a small fee in BNB." : ""}</p>
          <button className={q.ask === "lock" && !a?.locked ? "risk" : "main"} disabled={step !== null || (!demo && !wallet)}>{step ? "Waiting for you" : demo || !wallet ? words.button : `${words.button} in ${wallet.name === "Your wallet" ? "your wallet" : wallet.name}`}</button>
        </footer>
      </form>
    </Over>
  );
}
