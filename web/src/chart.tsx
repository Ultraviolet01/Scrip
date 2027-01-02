// The balance over the next two weeks, falling with each payment.

import { useEffect, useRef, useState } from "react";
import type { View } from "./model/view.ts";
import { amount, day } from "./parts.tsx";

const H = 232, TOP = 20, BOTTOM = 30, LEFT = 46, RIGHT = 10;
const num = (n: bigint) => Number(n / 10n ** 14n) / 10_000;
const axis = (v: number) => (Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${v}`);

function step(range: number): number {
  const raw = range / 3, size = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * size).find((s) => s >= raw)!;
}

export function Forecast({ view }: { view: View }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);

  const points = view.forecast;
  // The line starts at today's balance, before today's payments.
  const start = points[0]!.balance + points[0]!.paid.reduce((n, p) => n + p.amount, 0n);
  const values = [num(start), ...points.map((p) => num(p.balance))];
  const unit = step(Math.max(...values, 1) - Math.min(...values, 0));
  const high = Math.ceil(Math.max(...values, 1) / unit) * unit, low = Math.floor(Math.min(...values, 0) / unit) * unit;
  const slot = Math.max(0, width - LEFT - RIGHT) / points.length;
  const x = (i: number) => LEFT + slot * i;
  const y = (v: number) => TOP + ((high - v) / (high - low)) * (H - TOP - BOTTOM);

  let line = `M${x(0)} ${y(values[0]!)}`;
  points.forEach((p, i) => (line += `V${y(num(p.balance))}H${x(i + 1)}`));
  const ticks = Array.from({ length: Math.round((high - low) / unit) + 1 }, (_, i) => low + i * unit);
  const every = width < 480 ? 7 : width < 760 ? 4 : 2;
  const out = view.short ? points.findIndex((p) => p.day === view.short!.on) : -1;
  const p = at === null ? undefined : points[at];
  const toRight = out < points.length * 0.7;

  return (
    <div className="chart" ref={box} role="img" aria-label={`${view.token} over the next 14 days: from ${amount(start)} to ${amount(points.at(-1)!.balance)}${view.short ? `, running out on ${day(view.short.on)}` : ""}. The Wallets page has the same numbers as a table.`}>
      {width > 0 && (
        <svg width={width} height={H} aria-hidden="true"
          onPointerMove={(e) => setAt(Math.min(points.length - 1, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - LEFT) / slot))))}
          onPointerLeave={() => setAt(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={LEFT} x2={width - RIGHT} y1={y(t)} y2={y(t)} className={t === 0 ? "base" : "rule"} />
              <text x={LEFT - 10} y={y(t) + 4} textAnchor="end">{axis(t)}</text>
            </g>
          ))}
          <path d={`${line}V${y(0)}H${x(0)}Z`} className="under" />
          {points.map((q, i) => i % every === 0 && <text key={q.day} x={i === points.length - 1 ? x(i) + slot : x(i) + slot / 2} y={H - 6} textAnchor={i === points.length - 1 ? "end" : "middle"}>{day(q.day)}</text>)}
          {p && <rect x={x(at!)} y={TOP} width={slot} height={H - TOP - BOTTOM} className="column" />}
          <path d={line} className="left" />
          {out >= 0 && <circle cx={x(out)} cy={y(num(points[out]!.balance))} r="5" className="out" />}
          {p && <circle cx={x(at!) + slot / 2} cy={y(num(p.balance))} r="4.5" className="here" />}
        </svg>
      )}
      {width > 0 && out >= 0 && !p && (
        <span className="chart-tag" style={{ top: y(num(points[out]!.balance)) + 9, ...(toRight ? { left: x(out) + 10 } : { right: width - x(out) + 10 }) }}>Runs out {day(view.short!.on)}</span>
      )}
      {p && (
        <div className="tip" style={{ top: TOP, ...(at! < points.length / 2 ? { left: x(at! + 1) + 8 } : { right: width - x(at!) + 8 }) }}>
          <b className="num">{amount(p.balance)} {view.token}</b>
          <span>after {day(p.day)}</span>
          {p.paid.map((q, i) => <span key={i} className="tip-line"><i>{q.who}</i><i className="num">−{amount(q.amount)}</i></span>)}
        </div>
      )}
    </div>
  );
}
