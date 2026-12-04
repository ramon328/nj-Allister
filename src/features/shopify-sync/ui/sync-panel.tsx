"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Banner } from "@/components/ui";
import { Card, btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";
import { resolveSyncConflict } from "../actions";
import type { JsonValue, SyncChange, SyncConflict, SyncProgress, SyncReport, SyncRunView, SyncStats } from "../types";
import s from "./sync-panel.module.css";

const STAT_LABELS: Array<[keyof SyncStats, string]> = [
  ["creados", "Creados"],
  ["actualizados", "Actualizados"],
  ["sin_cambios", "Sin cambios"],
  ["conflictos", "Conflictos"],
  ["ocultados", "Ocultados"],
  ["colecciones_creadas", "Colecciones nuevas"],
  ["colecciones_actualizadas", "Colecciones actualizadas"],
  ["fotos_subidas", "Fotos subidas"],
];
const FIELD_LABEL: Record<string, string> = {
  description: "Descripción", price_clp: "Precio", compare_price_clp: "Precio tachado", price: "Precio", stock: "Stock / disponibilidad", variants: "Variantes",
  tags: "Etiquetas", images: "Fotos", active: "Visible", title: "Título", intro: "Introducción", membership: "Productos y orden", productos: "Productos", cambios: "Cambios", foto: "Foto",
};
const STATUS: Record<SyncRunView["status"], [string, "ok" | "warn" | "bad" | "neutral" | "info"]> = {
  ok: ["Completa", "ok"], partial: ["Parcial", "warn"], error: ["Error", "bad"], skipped: ["Omitida", "neutral"], running: ["En curso", "info"],
};
const ACTION: Record<SyncChange["action"], string> = { create: "Nuevo", update: "Actualizado", hide: "Ocultado", membership: "Productos/orden" };
const REASON: Record<SyncConflict["reason"], string> = { "editado-en-panel": "Editado en el panel después de la última sincronización", "cambio-de-precio-grande": "Cambio de precio mayor al 40 %", "titulo-distinto": "Aviso: el título cambió en Shopify (no se cambia el nombre corto)", error: "Error" };

const fmtDate = (iso: string) => new Date(iso).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Santiago" });
function show(v: JsonValue): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v || "—";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === "string" ? x.split("/").pop() ?? x : JSON.stringify(x))).join(", ") : "—";
  return Object.entries(v).map(([k, x]) => `${k}: ${show(x)}`).join(" · ");
}

export function SyncPanel({ runs }: { runs: SyncRunView[] }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<string>("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<SyncReport | null>(null);

  const last = runs.find((r) => r.changes || r.conflicts) ?? null;
  const shown: { id: string | null; status: SyncRunView["status"]; dry: boolean; message: string; stats: Partial<SyncStats>; changes: SyncChange[]; conflicts: SyncConflict[]; at?: string } | null = live
    ? { id: live.runId, status: live.status, dry: live.dryRun, message: live.message, stats: live.stats, changes: live.changes, conflicts: live.conflicts }
    : last
      ? { id: last.id, status: last.status, dry: last.dry_run, message: last.message ?? "", stats: last.stats, changes: last.changes ?? [], conflicts: last.conflicts ?? [], at: last.started_at }
      : null;

  async function start(dryRun: boolean) {
    setRunning(true);
    setError(null);
    setLive(null);
    setPhase("Conectando con Shopify…");
    setProgress(null);
    try {
      const res = await fetch("/api/admin/shopify-sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dryRun }) });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? `Error ${res.status}`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as SyncProgress;
          if (e.type === "phase") setPhase(e.message);
          else if (e.type === "progress") {
            setPhase(e.message);
            setProgress({ done: e.done, total: e.total });
          } else if (e.type === "done") setLive(e.report);
          else if (e.type === "error") setError(e.message);
        }
      }
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo sincronizar.");
    } finally {
      setRunning(false);
      setPhase("");
      setProgress(null);
    }
  }

  return (
    <div className="stack">
      <Card
        title="Sincronizar con Shopify"
        actions={
          <>
            <button type="button" className={btn.secondary} onClick={() => start(true)} disabled={running}>Simular (sin escribir)</button>
            <button type="button" className={btn.primary} onClick={() => start(false)} disabled={running} aria-busy={running}><Icon name="spark" />{running ? "Sincronizando…" : "Sincronizar con Shopify"}</button>
          </>
        }
      >
        <p className={s.lead}>
          Trae de la tienda original los cambios en títulos, descripciones (con tablas), precios, disponibilidad, variantes, fotos y colecciones.
          Se ejecuta sola cada 6 horas. Lo que edites aquí en el panel <strong>no se pisa</strong>: si cambió en los dos lados, queda como conflicto para que elijas.
        </p>
        {running ? (
          <div className={s.progress} role="status" aria-live="polite">
            <p>{phase}</p>
            <div className={s.bar} aria-hidden="true"><span style={{ width: progress && progress.total ? `${Math.round((progress.done / progress.total) * 100)}%` : "12%" }} className={progress ? "" : s.barIndeterminate} /></div>
            {progress ? <p className={s.muted}>{progress.done} de {progress.total}</p> : null}
          </div>
        ) : null}
        {error ? <Banner tone="error">{error}</Banner> : null}
      </Card>

      {shown ? <RunReport run={shown} /> : <Card title="Último informe"><p className={s.muted}>Aún no hay sincronizaciones.</p></Card>}

      <Card title="Historial" flush>
        {runs.length === 0 ? (
          <p className={s.empty}>Sin ejecuciones todavía.</p>
        ) : (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th scope="col">Fecha</th><th scope="col">Origen</th><th scope="col">Estado</th><th scope="col">Resumen</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.started_at)}</td>
                    <td>{r.trigger === "cron" ? "Automática" : "Manual"}{r.dry_run ? " · simulación" : ""}</td>
                    <td><Badge tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge></td>
                    <td className={s.msg}>{r.message ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function RunReport({ run }: { run: { id: string | null; status: SyncRunView["status"]; dry: boolean; message: string; stats: Partial<SyncStats>; changes: SyncChange[]; conflicts: SyncConflict[]; at?: string } }) {
  const pending = run.conflicts.filter((c) => c.reason !== "titulo-distinto" && c.reason !== "error");
  const notices = run.conflicts.filter((c) => c.reason === "titulo-distinto" || c.reason === "error");
  return (
    <Card title={<>Último informe {run.dry ? <Badge tone="info">Simulación</Badge> : null} <Badge tone={STATUS[run.status][1]}>{STATUS[run.status][0]}</Badge></>}>
      {run.at ? <p className={s.muted}>{fmtDate(run.at)}</p> : null}
      <p className={s.summary}>{run.message}</p>
      <dl className={s.stats}>
        {STAT_LABELS.map(([k, label]) => (
          <div key={k} className={k === "conflictos" && (run.stats[k] ?? 0) > 0 ? s.statWarn : undefined}><dt>{label}</dt><dd>{run.stats[k] ?? 0}</dd></div>
        ))}
      </dl>

      {pending.length ? (
        <section className={s.block} aria-labelledby="sync-conflicts">
          <h3 id="sync-conflicts" className={s.h3}>Conflictos ({pending.length})</h3>
          <ul className={s.list}>
            {run.conflicts.map((c, i) => (c.reason === "titulo-distinto" || c.reason === "error" ? null : <ConflictItem key={`${c.id}-${c.field}-${i}`} c={c} index={i} runId={run.id} />))}
          </ul>
        </section>
      ) : null}

      {run.changes.length ? (
        <section className={s.block} aria-labelledby="sync-changes">
          <h3 id="sync-changes" className={s.h3}>Cambios ({run.changes.length})</h3>
          <ul className={s.list}>
            {run.changes.map((ch, i) => (
              <li key={`${ch.id}-${i}`} className={s.item}>
                <details>
                  <summary>
                    <Badge tone={ch.action === "create" ? "ok" : ch.action === "hide" ? "warn" : "neutral"}>{ACTION[ch.action]}</Badge>
                    <span className={s.itemLabel}>{ch.entity === "collection" ? "Colección " : ""}{ch.label}</span>
                    {ch.fields ? <span className={s.muted}>{Object.keys(ch.fields).map((k) => FIELD_LABEL[k] ?? k).join(", ")}</span> : null}
                    {ch.slug && ch.entity === "product" && ch.action !== "hide" ? <a className={s.link} href={`/lentes/${ch.slug}`} target="_blank" rel="noopener">Ver</a> : null}
                  </summary>
                  {ch.note ? <p className={s.note}>{ch.note}</p> : null}
                  {ch.fields ? (
                    <dl className={s.diff}>
                      {Object.entries(ch.fields).map(([k, v]) => (
                        <div key={k}><dt>{FIELD_LABEL[k] ?? k}</dt><dd><span className={s.before}>{show(v.antes)}</span><span aria-hidden="true"> → </span><span className={s.after}>{show(v.despues)}</span></dd></div>
                      ))}
                    </dl>
                  ) : null}
                </details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {notices.length ? (
        <section className={s.block} aria-labelledby="sync-notices">
          <h3 id="sync-notices" className={s.h3}>Avisos ({notices.length})</h3>
          <ul className={s.list}>
            {notices.map((c, i) => <li key={`${c.id}-${i}`} className={s.item}><span className={s.itemLabel}>{c.label}</span> <span className={s.muted}>{REASON[c.reason]}: {show(c.theirs)}</span></li>)}
          </ul>
        </section>
      ) : null}
    </Card>
  );
}

function ConflictItem({ c, index, runId }: { c: SyncConflict; index: number; runId: string | null }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  const resolve = (choice: "ours" | "shopify") =>
    start(async () => {
      if (!runId) return;
      const r = await resolveSyncConflict(runId, index, choice);
      setMsg(r.message ?? null);
      if (r.status === "success") router.refresh();
    });
  return (
    <li className={s.item}>
      <p><span className={s.itemLabel}>{c.label}</span> · {FIELD_LABEL[c.field] ?? c.field}</p>
      <p className={s.muted}>{REASON[c.reason]}</p>
      <dl className={s.diff}>
        <div><dt>En el panel</dt><dd>{show(c.ours)}</dd></div>
        <div><dt>En Shopify</dt><dd>{show(c.theirs)}</dd></div>
      </dl>
      {c.resolved ? (
        <p className={s.note}>Resuelto: {c.resolved === "ours" ? "se conservó la versión del panel" : "se usa la versión de Shopify"}.</p>
      ) : runId ? (
        <div className={s.row}>
          <button type="button" className={btn.secondary} disabled={pending} onClick={() => resolve("ours")}>Mantener la del panel</button>
          <button type="button" className={btn.secondary} disabled={pending} onClick={() => resolve("shopify")}>Usar la de Shopify</button>
          {msg ? <span className={s.muted} role="status">{msg}</span> : null}
        </div>
      ) : null}
    </li>
  );
}
