"use client";
import { useId, useState } from "react";
import { formatCLP } from "@/lib/format";
import s from "./analytics.module.css";

type Point = { day: string; sales: number; orders: number };

const W = 1040;
const H = 300;
const PAD = { top: 12, right: 8, bottom: 28, left: 60 };
const dayLabel = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtDay = (d: string) => dayLabel.format(new Date(`${d}T12:00:00Z`));
const compact = new Intl.NumberFormat("es-CL", { notation: "compact", maximumFractionDigits: 1 });

/** Escala "linda" para el eje Y: 0 → máximo redondeado en 4 tramos. */
function niceMax(v: number) {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = [1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10;
  return n * p;
}

/** Ventas por día: área + línea de 2 px, cruceta y tooltip al pasar (una sola serie, sin leyenda). */
export function SalesChart({ data }: { data: Point[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, "");
  const max = niceMax(Math.max(...data.map((d) => d.sales)));
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (data.length <= 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.sales).toFixed(1)}`).join("");
  const area = `${line}L${x(data.length - 1).toFixed(1)},${PAD.top + ih}L${x(0).toFixed(1)},${PAD.top + ih}Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const xTicks = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PAD.left) / iw) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  }

  const h = hover !== null ? data[hover] : null;
  return (
    <div className={s.chart}>
      <svg viewBox={`0 0 ${W} ${H}`} className={s.svg} role="img" aria-label={`Ventas por día, ${data.length} días. Máximo diario ${formatCLP(Math.max(...data.map((d) => d.sales)))}.`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--series-1)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--series-1)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? s.base : s.grid} />
            <text x={PAD.left - 8} y={y(t)} className={`${s.tick} ${s.ytick}`} textAnchor="end" dominantBaseline="middle">{t === 0 ? "0" : `$${compact.format(t)}`}</text>
          </g>
        ))}
        {xTicks.map((i) => (
          <text key={i} x={x(i)} y={H - 6} className={s.tick} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>{fmtDay(data[i].day)}</text>
        ))}
        <path d={area} fill={`url(#g${gid})`} />
        <path d={line} fill="none" stroke="var(--series-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {h && hover !== null ? (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + ih} className={s.cross} />
            <circle cx={x(hover)} cy={y(h.sales)} r="5" fill="var(--series-1)" stroke="#fff" strokeWidth="2" />
          </g>
        ) : null}
        <rect x={PAD.left} y={PAD.top} width={iw} height={ih} fill="transparent" />
      </svg>
      {h && hover !== null ? (
        <div className={s.tip} style={{ left: `${(x(hover) / W) * 100}%` }} role="status">
          <strong>{fmtDay(h.day)}</strong>
          <span>{formatCLP(h.sales)}</span>
          <small>{h.orders} {h.orders === 1 ? "pedido" : "pedidos"}</small>
        </div>
      ) : null}
      <details className={s.table}>
        <summary>Ver como tabla</summary>
        <div className="atable-wrap"><table className="atable">
          <thead><tr><th>Día</th><th className="num">Ventas</th><th className="num">Pedidos</th></tr></thead>
          <tbody>{data.filter((d) => d.orders > 0).map((d) => <tr key={d.day}><td>{fmtDay(d.day)}</td><td className="num">{formatCLP(d.sales)}</td><td className="num">{d.orders}</td></tr>)}
            {data.every((d) => d.orders === 0) ? <tr><td colSpan={3} className="atable__empty">Sin ventas en el período.</td></tr> : null}
          </tbody>
        </table></div>
      </details>
    </div>
  );
}
