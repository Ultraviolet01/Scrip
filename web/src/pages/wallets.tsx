import { useState, type ReactNode } from "react";
import { TakeBack } from "../contract.tsx";
import { totalOf } from "../model/view.ts";
import { amount, CopyButton, cut, day, exact, OnChain, Sheet, short, Stamp, StatusStamp, Sum, Title, useDesk } from "../parts.tsx";
import { go } from "../router.ts";

/** Enough BNB for a few dozen transactions. */
const LOW_GAS = 2n * 10n ** 14n;

export function Wallets({ adding }: { adding: string | null }) {
  const { view: v, base } = useDesk();
  const m = v.money[v.token], { addresses: a } = v;
  const other = v.token === "USDC" ? "USDT" : "USDC", rest = totalOf(v.money[other]);
  const low = v.gas !== undefined && v.gas < LOW_GAS;
  return (
    <>
      <Title text="Wallets" actions={<button className="main" onClick={() => go(`${base}/wallets?add=${a.contract ? "contract" : "wallet"}`)}>Add money</button>}>
        {v.known ? <>You have <b>{amount(totalOf(m))} {v.token}</b>{rest > 0n && <> and {amount(rest)} {other}</>}, in three places. {v.short ? `It runs out on ${day(v.short.on)}: ${short(v.short.missing)} ${v.short.token} is missing for the next two weeks.` : "It covers the next two weeks."}</> : "Scrip has not read your balances yet."}
      </Title>
      <ul className="pockets">
        <Pocket id="private" name="Private balance" sum={m?.private} address={a.pay} add="Send USDC or USDT to this Pay Address from AnomaPay." open={adding === "private"}
          marks={<Stamp tone="good">Hidden</Stamp>} extra={m?.settling ? "A payment is on its way. Its change comes back once it lands." : m && m.arriving > 0n ? `${short(m.arriving)} ${v.token} more is on its way here.` : undefined}>
          People are paid from here. Nobody else can see what is in it. Scrip fills it ahead of time and in round amounts, so that your payroll does not show.
        </Pocket>
        <Pocket id="contract" name="Your contract" sum={a.contract ? m?.contract ?? v.held?.[v.token] : 0n} address={a.contract} path="address" add="Send USDC or USDT to this address on BNB Chain." open={adding === "contract"}
          marks={!a.contract ? <Stamp tone="dull">Not set up</Stamp> : v.allowance?.locked ? <Stamp tone="bad">Locked</Stamp> : <Stamp tone="dull">Public, with a limit</Stamp>} extra={v.allowance?.locked ? "Locked: Scrip can take nothing." : a.contract && m ? `Scrip may take ${short(m.drawable)} ${v.token} now.` : undefined}
          actions={a.contract && <><TakeBack /><button onClick={() => go(`${base}/rules`)}>Change the limit</button></>}>
          It keeps most of your money and gives Scrip only what your limit allows. You can take everything back at any time.
        </Pocket>
        <Pocket id="wallet" name="Scrip's wallet" sum={m?.wallet} address={a.wallet} path="address" add="Send only USDC, USDT or BNB, and only on BNB Chain." open={adding === "wallet"}
          marks={low ? <Stamp tone="ask">Needs BNB</Stamp> : <Stamp tone="dull">Public</Stamp>} extra={v.gas === undefined ? undefined : `${amount(v.gas, 4)} BNB for network fees${low ? ", which is not enough for long" : ""}.`}>
          An ordinary wallet that money passes through on its way to the private balance. Anyone can see it.
        </Pocket>
      </ul>
      <Left />
    </>
  );
}

function Pocket({ id, name, sum, address, path, add, open, marks, extra, actions, children }: { id: string; name: string; sum: bigint | undefined; address: string | undefined; path?: string; add: string; open: boolean; marks: ReactNode; extra?: string | undefined; actions?: ReactNode; children: ReactNode }) {
  const { view: v, demo } = useDesk();
  const [shown, setShown] = useState(false);
  return (
    <li className={`pocket of-${id}`}>
      <span className="pocket-side" aria-hidden="true" />
      <div className="pocket-top"><h2>{name}</h2>{marks}<Sum n={sum} token={v.token} size="large" /></div>
      <div className="pocket-words"><p>{children}</p>{extra && <p><b>{extra}</b></p>}</div>
      <div className="actions">{address && <button aria-expanded={open || shown} onClick={() => setShown(!shown)}>{demo ? "Address" : cut(address, 6, 6)}</button>}{actions}</div>
      {address && (open || shown) && (
        <div className="pocket-address">
          {demo ? <p>The demo has no real addresses. In your own Scrip, this is where you copy the address and add money.</p> : <><p>{add}</p><code>{address}</code><div className="actions"><CopyButton text={address} label="Copy address" />{path && <OnChain path={`${path}/${address}`} />}</div></>}
        </div>
      )}
    </li>
  );
}

/** The chart on the Overview, as numbers. */
function Left() {
  const { view: v } = useDesk();
  let left = totalOf(v.money[v.token]);
  const list = v.upcoming.filter((u) => u.token === v.token && !["sending", "paused", "blocked"].includes(u.status));
  return (
    <Sheet title="After each payment" note={`The next two weeks, in ${v.token}. Scrip never pays part of a bill: it waits until there is enough.`}>
      <table className="sums">
        <thead><tr><th>Day</th><th>Who</th><th>Out</th><th>Left</th></tr></thead>
        <tbody>
          <tr><td>Now</td><td /><td /><td>{v.known ? amount(left) : "?"}</td></tr>
          {list.map((u) => {
            left -= u.amount;
            return <tr key={u.ref}><td>{day(u.due)}</td><td><b>{u.who}</b> <StatusStamp status={u.status} short={u.short} /></td><td>{exact(u.amount)}</td><td className={v.known && left < 0n ? "is-wrong" : ""}>{v.known ? amount(left) : "?"}</td></tr>;
          })}
        </tbody>
      </table>
    </Sheet>
  );
}
