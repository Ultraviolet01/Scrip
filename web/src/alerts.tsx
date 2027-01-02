// The alerts card on the Settings page: what Scrip would say, and connecting a Telegram bot.

import { useEffect, useState } from "react";
import { Sign } from "./icons.tsx";
import { capital, Sheet, useDesk } from "./parts.tsx";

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
    <Sheet title="Alerts on your phone" className="alerts">
      <div>
        <p>A Telegram message when a payment needs your approval, keeps failing or is late, when money is running low, and when Scrip stops running. It repeats once a day until it is solved, and only writes in your sending hours.</p>
        {demo ? <p>In your own Scrip you connect a Telegram bot here.</p>
          : bot ? (
            <>
              <p className="sealed"><Sign of="bell" />On, through @{bot}</p>
              {undelivered && <p className="caution is-bad">The last message did not arrive: {undelivered}.</p>}
              <div className="actions">
                <button disabled={busy} onClick={() => attempt(async () => { await alerts!({ do: "test" }); await refresh(); say("Sent. Look at your phone."); })}>Send a test</button>
                <button disabled={busy} onClick={() => attempt(async () => { await alerts!({ do: "off" }); await refresh(); say("Alerts are off"); })}>Turn off</button>
              </div>
            </>
          ) : started ? (
            <div className="connect">
              <p>Open your bot and press <b>Start</b>. This page notices by itself.</p>
              <div className="actions">
                <a className="button main" href={`https://t.me/${started.bot}?start=${started.code}`} target="_blank" rel="noreferrer">Open @{started.bot}</a>
                <button onClick={() => setStarted(null)}>Cancel</button>
              </div>
              <small role="status">Waiting for you. If the button does not work, send your bot this message:</small>
              <code>/start {started.code}</code>
            </div>
          ) : (
            <form className="connect" onSubmit={(e) => { e.preventDefault(); void attempt(async () => setStarted(await alerts!({ do: "connect", token: token.trim() }) as { bot: string; code: string })); }}>
              <p>In Telegram, write <b>/newbot</b> to <b>@BotFather</b> and choose a name. It gives you a token. Paste it here.</p>
              <label className="ask-for"><span>Bot token</span><input id="bot-token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} required /></label>
              <button className="main" disabled={busy}>{busy ? "Asking Telegram" : "Continue"}</button>
            </form>
          )}
        {problem && <p className="caution is-bad" role="alert">{capital(problem)}</p>}
      </div>
      <div className="says">
        <p>{text ? bot || demo ? "What it says right now" : "What it would say right now" : "Right now"}</p>
        <div className="message">{text || "Nothing needs you, so it stays quiet."}</div>
        <small>Telegram can read these messages, so they never say who, how much or for what. It does learn that you use Scrip, and when Scrip needs you.</small>
      </div>
    </Sheet>
  );
}
