// The alerts card on the Settings page: what Scrip would say, and connecting a Telegram bot.

import { useEffect, useState } from "react";
import { Bell } from "./icons.tsx";
import { capital, useDesk } from "./parts.tsx";

export function Alerts() {
  const { view: v, demo, alerts, refresh, say } = useDesk();
  const [token, setToken] = useState("");
  const [started, setStarted] = useState<{ bot: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const attempt = async (job: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    try {
      await job();
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  // Once the bot is known, wait for its owner to press Start in Telegram.
  useEffect(() => {
    if (!started || !alerts) return;
    let over = false;
    const look = async () => {
      while (!over) {
        await new Promise((r) => setTimeout(r, 2000));
        if (over) return;
        try {
          if (!(await alerts({ do: "check" })).on) continue;
          if (over) return;
          setToken("");
          setStarted(null);
          await refresh();
          say("Alerts are on");
        } catch (e) {
          if (over) return;
          setStarted(null);
          setProblem(e instanceof Error && e.message ? e.message : "That did not work.");
        }
        return;
      }
    };
    void look();
    return () => void (over = true);
  }, [started, alerts, refresh, say]);

  const { bot, problem: undelivered, text } = v.alerts;
  return (
    <section className="card pad alerts">
      <div>
        <h2>Alerts on your phone</h2>
        <p className="sub">A Telegram message when a payment needs your approval, keeps failing or is late, when money is running low, and when Scrip stops running. It repeats once a day until it is solved, and only writes in your sending hours.</p>
        {demo ? <p className="sub">In your own Scrip you connect a Telegram bot here.</p>
          : bot ? (
            <>
              <p className="on-line"><Bell size={16} />On, through @{bot}</p>
              {undelivered && <p className="warning">The last message did not arrive: {undelivered}.</p>}
              <div className="buttons">
                <button className="btn" disabled={busy} onClick={() => attempt(async () => { await alerts!({ do: "test" }); await refresh(); say("Sent. Look at your phone."); })}>Send a test</button>
                <button className="btn" disabled={busy} onClick={() => attempt(async () => { await alerts!({ do: "off" }); await refresh(); say("Alerts are off"); })}>Turn off</button>
              </div>
            </>
          ) : started ? (
            <div className="connect">
              <p>Open your bot and press <b>Start</b>. This page notices by itself.</p>
              <div className="buttons">
                <a className="btn primary" href={`https://t.me/${started.bot}?start=${started.code}`} target="_blank" rel="noreferrer">Open @{started.bot}</a>
                <button className="btn" onClick={() => setStarted(null)}>Cancel</button>
              </div>
              <small role="status">Waiting for you. If the button does not work, send your bot this message:</small>
              <code className="mono">/start {started.code}</code>
            </div>
          ) : (
            <form className="connect" onSubmit={(e) => { e.preventDefault(); void attempt(async () => setStarted(await alerts!({ do: "connect", token: token.trim() }) as { bot: string; code: string })); }}>
              <p>In Telegram, write <b>/newbot</b> to <b>@BotFather</b> and choose a name. It gives you a token. Paste it here.</p>
              <label className="field"><span>Bot token</span><input id="bot-token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} required /></label>
              <button className="btn primary" disabled={busy}>{busy ? "Asking Telegram" : "Continue"}</button>
            </form>
          )}
        {problem && <p className="warning" role="alert">{capital(problem)}</p>}
      </div>
      <div className="says">
        <p className="quiet-t">{text ? bot || demo ? "What it says right now" : "What it would say right now" : "Right now"}</p>
        <div className="bubble">{text || "Nothing needs you, so it stays quiet."}</div>
        <small>Telegram can read these messages, so they never say who, how much or for what. It does learn that you use Scrip, and when Scrip needs you.</small>
      </div>
    </section>
  );
}
