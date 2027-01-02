import { useState } from "react";
import { ContractRules } from "../contract.tsx";
import { Amount, plain, Sheet, short, Title, useDesk } from "../parts.tsx";

const hour = (n: number) => `${String(n).padStart(2, "0")}:00`;

export function Rules() {
  return (
    <>
      <Title text="Rules">What Scrip may do without asking. Only you can change this page, and only your own wallet the second part.</Title>
      <OwnRules />
      <ContractRules />
    </>
  );
}

/** A form to fill in, written as the sentences it stands for. */
function OwnRules() {
  const { view: { limits: l }, act, busy } = useDesk();
  const saved = { perPayment: plain(l.perPayment), perDay: plain(l.perDay), maxFee: plain(l.maxFee), roundTo: plain(l.roundTo), leadDays: `${l.leadDays}`, sendFrom: `${l.sendFrom}`, sendTo: `${l.sendTo}` };
  type Field = keyof typeof saved;
  // Only what was typed is kept, so news from the agent never overwrites it.
  const [typed, setTyped] = useState<Partial<typeof saved>>({});
  const now = { ...saved, ...typed };
  const type = (k: Field) => (value: string) => setTyped((t) => ({ ...t, [k]: value }));
  const touched = (Object.keys(typed) as Field[]).some((k) => typed[k] !== saved[k]);
  const save = async () => {
    const { leadDays, sendFrom, sendTo, ...sums } = now;
    const ok = await act({ do: "limits", ...sums, leadDays: Number(leadDays || "x"), sendFrom: Number(sendFrom), sendTo: Number(sendTo) }, "Your rules are saved");
    if (ok) setTyped({});
  };
  const blank = (k: Field, unit: string, label: string) => <Amount id={k} label={label} value={now[k]} unit={unit} onType={type(k)} />;
  const clock = (k: "sendFrom" | "sendTo", first: number, label: string) => <select id={k} aria-label={label} value={now[k]} onChange={(e) => type(k)(e.target.value)}>{Array.from({ length: 24 }, (_, i) => <option key={i} value={i + first}>{hour(i + first)}</option>)}</select>;
  return (
    <Sheet title="What Scrip pays by itself" note={`USDC and USDT both count as dollars. ${short(l.usedToday)} used in the last 24 hours.`}>
      <form className="sentences" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>Pay someone I approved without asking, up to {blank("perPayment", "USD", "Most for one payment")} at once and {blank("perDay", "USD", "Most in 24 hours")} in any 24 hours.</p>
        <p>Send payments between {clock("sendFrom", 0, "Earliest hour")} and {clock("sendTo", 1, "Latest hour")} UTC, at another time each day, so nobody can spot a payday.</p>
        <p>Make money private {blank("leadDays", "days", "Days ahead")} before it is needed, in steps of {blank("roundTo", "USD", "Steps")}, so the top-up does not give away the day or the total.</p>
        <p>Pay AnomaPay {blank("maxFee", "USD", "Highest fee")} at most for one transfer.</p>
        {touched && <footer><button type="button" onClick={() => setTyped({})}>Undo</button><button className="main" disabled={busy}>Save rules</button></footer>}
      </form>
    </Sheet>
  );
}
