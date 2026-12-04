/* Bloques de analíticas (servidor): KPIs con variación, barras horizontales y mezcla nuevos/recurrentes. */
import { formatCLP } from "@/lib/format";
import type { Kpi } from "../queries";
import s from "./analytics.module.css";

function delta(k: Kpi) {
  if (!k.prev) return k.value ? { text: "nuevo", tone: "up" as const } : null;
  const pct = Math.round(((k.value - k.prev) / k.prev) * 100);
  return { text: `${pct > 0 ? "+" : ""}${pct}%`, tone: pct > 0 ? ("up" as const) : pct < 0 ? ("down" as const) : ("flat" as const) };
}

export function KpiTile({ label, kpi, money }: { label: string; kpi: Kpi; money?: boolean }) {
  const d = delta(kpi);
  return (
    <div className={s.kpi}>
      <span className={s.kpiLabel}>{label}</span>
      <strong className={s.kpiValue}>{money ? formatCLP(kpi.value) : kpi.value.toLocaleString("es-CL")}</strong>
      <span className={s.kpiDelta}>
        {d ? <b className={s[d.tone]}>{d.tone !== "flat" ? <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true" className={s.arrow}><path d={d.tone === "up" ? "M5 1.5 9 8H1Z" : "M5 8.5 1 2h8Z"} fill="currentColor" /></svg> : null}{d.text}</b> : null}
        <small>{d ? <>vs. período anterior{kpi.prev ? ` (${money ? formatCLP(kpi.prev) : kpi.prev})` : ""}</> : "Sin datos en este período"}</small>
      </span>
    </div>
  );
}

export function BarList({ rows, empty }: { rows: Array<{ key: string; label: string; value: number; sub?: string; href?: string }>; empty: string }) {
  if (!rows.length) return <p className={s.empty}>{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ol className={s.bars}>
      {rows.map((r) => (
        <li key={r.key} className={s.barRow}>
          <span className={s.barLabel}>{r.href ? <a href={r.href}>{r.label}</a> : r.label}{r.sub ? <small>{r.sub}</small> : null}</span>
          <span className={s.barValue}>{formatCLP(r.value)}</span>
          <span className={s.barTrack} aria-hidden="true"><span className={s.barFill} style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></span>
        </li>
      ))}
    </ol>
  );
}

export function CustomerMix({ data }: { data: { newCount: number; returningCount: number; newRevenue: number; returningRevenue: number } }) {
  const total = data.newRevenue + data.returningRevenue;
  if (!total) return <p className={s.empty}>Sin ventas en el período.</p>;
  const pctNew = Math.round((data.newRevenue / total) * 100);
  return (
    <div className={s.mix}>
      <div className={s.mixBar} role="img" aria-label={`Clientes nuevos ${pctNew}% de las ventas, recurrentes ${100 - pctNew}%`}>
        {data.newRevenue ? <span className={s.mixNew} style={{ flexGrow: data.newRevenue }} /> : null}
        {data.returningRevenue ? <span className={s.mixRet} style={{ flexGrow: data.returningRevenue }} /> : null}
      </div>
      <ul className={s.mixLegend}>
        <li><i className={s.mixNew} aria-hidden="true" /><span>Nuevos</span><strong>{formatCLP(data.newRevenue)}</strong><small>{data.newCount} {data.newCount === 1 ? "cliente" : "clientes"} · {pctNew}%</small></li>
        <li><i className={s.mixRet} aria-hidden="true" /><span>Recurrentes</span><strong>{formatCLP(data.returningRevenue)}</strong><small>{data.returningCount} {data.returningCount === 1 ? "cliente" : "clientes"} · {100 - pctNew}%</small></li>
      </ul>
    </div>
  );
}
