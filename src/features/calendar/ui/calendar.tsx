"use client";
/* eslint-disable @next/next/no-img-element -- vistas previas locales (blob:) y miniaturas chicas del bucket: next/image no aporta aquí. */
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type DragEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge, Banner } from "@/components/ui";
import { btn, EmptyState } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";
import { toast } from "@/features/admin/ui/toast";
import type { ScheduledMedia } from "@/lib/supabase/database.types";
import { bulkCreateCalendarPosts, discardCalendarUpload, rescheduleCalendarPost } from "../actions";
import type { CalendarPost, PublishStatus } from "../server";
import { addDays, KIND_LABEL, spreadSchedule, STATUS_LABEL, STATUS_TONE, utcToLocal, weekdayOf, zonedToUtc } from "../shared";
import { Composer, Sheet } from "./composer";
import { uploadToPost } from "./media-client";
import s from "./calendar.module.css";

export type CalView = "month" | "week" | "list";
const VIEW_PARAM: Record<CalView, string> = { month: "mes", week: "semana", list: "lista" };
const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const DEFAULT_TIME = "19:00";
const MOVABLE = new Set(["draft", "scheduled", "failed"]);

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const monthLabel = (date: string) => cap(new Date(`${date}T12:00:00Z`).toLocaleDateString("es-CL", { month: "long", year: "numeric", timeZone: "UTC" }));
const dayLabel = (date: string) => cap(new Date(`${date}T12:00:00Z`).toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }));
const COUNT_LABEL: Record<"scheduled" | "draft" | "published" | "failed", [string, string]> = {
  scheduled: ["programado", "programados"],
  draft: ["borrador", "borradores"],
  published: ["publicado", "publicados"],
  failed: ["con error", "con error"],
};
const shortDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("es-CL", { day: "numeric", month: "short", timeZone: "UTC" });

type Props = { view: CalView; anchor: string; today: string; days: string[]; posts: CalendarPost[]; undated: CalendarPost[]; status: PublishStatus };

export function CalendarApp({ view, anchor, today, days, posts, undated, status }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ post: CalendarPost | null; date: string; time: string } | null>(null);
  const [bulk, setBulk] = useState(false);
  const [selected, setSelected] = useState(anchor.slice(0, 7) === today.slice(0, 7) ? today : anchor);
  const [, startMove] = useTransition();
  const weekRef = useRef<HTMLDivElement>(null);
  // La semana abre a las 07:00 (de madrugada casi no se publica).
  useEffect(() => {
    const el = weekRef.current;
    const row = el?.querySelector<HTMLElement>('[data-hour="7"]');
    if (el && row) el.scrollTop = row.offsetTop - 72;
  }, [view, anchor]);
  const [shown, moveLocal] = useOptimistic(posts, (cur: CalendarPost[], m: { id: string; iso: string }) => cur.map((p) => (p.id === m.id ? { ...p, scheduled_at: m.iso } : p)));

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarPost[]>();
    for (const p of shown) {
      const l = utcToLocal(p.scheduled_at);
      if (!l) continue;
      map.set(l.date, [...(map.get(l.date) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? ""));
    return map;
  }, [shown]);

  const href = (patch: { vista?: CalView; fecha?: string }) => {
    const u = new URLSearchParams({ vista: VIEW_PARAM[patch.vista ?? view], fecha: patch.fecha ?? anchor });
    return `/admin/canales/calendario?${u}`;
  };
  const step = view === "month" ? null : view === "week" ? 7 : 30;
  const prev = step ? addDays(anchor, -step) : shiftMonth(anchor, -1);
  const next = step ? addDays(anchor, step) : shiftMonth(anchor, 1);
  const title = view === "week" ? `${shortDay(days[0])} – ${shortDay(days[6])}` : view === "month" ? monthLabel(anchor) : `Desde ${shortDay(days[0])}`;

  const refresh = () => router.refresh();
  const open = (post: CalendarPost) => setEditing({ post, date: "", time: "" });
  const create = (date: string, time = DEFAULT_TIME) => setEditing({ post: null, date: date < today ? today : date, time });

  function drop(e: DragEvent, date: string, hour?: number) {
    e.preventDefault();
    e.currentTarget.classList.remove(s.dropOn);
    const id = e.dataTransfer.getData("text/x-post");
    const p = shown.find((x) => x.id === id);
    if (!p) return;
    const cur = utcToLocal(p.scheduled_at);
    const time = hour === undefined ? (cur?.time ?? DEFAULT_TIME) : `${String(hour).padStart(2, "0")}:${cur?.time.slice(3) ?? "00"}`;
    if (cur && cur.date === date && cur.time === time) return;
    const at = zonedToUtc(date, time);
    if (!at) return;
    startMove(async () => {
      moveLocal({ id, iso: at.toISOString() });
      const r = await rescheduleCalendarPost(id, date, time);
      toast(r.message, r.ok ? "ok" : "error");
      router.refresh();
    });
  }
  const dragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("text/x-post")) return;
    e.preventDefault();
    e.currentTarget.classList.add(s.dropOn);
  };
  const dragLeave = (e: DragEvent) => e.currentTarget.classList.remove(s.dropOn);

  const counts = shown.reduce<Record<string, number>>((a, p) => ({ ...a, [p.status]: (a[p.status] ?? 0) + 1 }), {});

  return (
    <div className={s.wrap}>
      {!status.canPublish ? (
        <Banner tone="warn">
          <strong>Conecta Instagram para publicar automáticamente.</strong> {status.reason} Mientras tanto puedes planificar y programar: se publica solo apenas se conecte en <Link href="/admin/canales/meta" className={s.link}>Marketing → Meta</Link>.
        </Banner>
      ) : (
        <p className={s.connected}><span className={s.dot} aria-hidden="true" />Publicando en <strong>@{status.igUsername}</strong>. Lo programado sale solo (se revisa cada 5 minutos).</p>
      )}

      <div className={s.toolbar}>
        <div className={s.nav}>
          <Link href={href({ fecha: prev })} className={s.navBtn} aria-label="Anterior"><Icon name="arrow-left" /></Link>
          <Link href={href({ fecha: today })} className={btn.secondary}>Hoy</Link>
          <Link href={href({ fecha: next })} className={s.navBtn} aria-label="Siguiente"><Icon name="arrow-right" /></Link>
          <h2 className={s.period} data-testid="cal-period">{title}</h2>
        </div>
        <nav className={s.tabs} aria-label="Vista">
          {(["month", "week", "list"] as CalView[]).map((v) => (
            <Link key={v} href={href({ vista: v })} className={`${s.tab} ${v === view ? s.tabOn : ""}`} aria-current={v === view ? "page" : undefined}>
              {v === "month" ? "Mes" : v === "week" ? "Semana" : "Lista"}
            </Link>
          ))}
        </nav>
        <div className={s.actions}>
          <button type="button" className={btn.secondary} onClick={() => setBulk(true)} data-testid="cal-bulk">Subir varias</button>
          <button type="button" className={btn.primary} onClick={() => create(selected >= today ? selected : today)} data-testid="cal-new"><Icon name="plus" /> Nuevo post</button>
        </div>
      </div>

      <p className={s.summary}>
        {(["scheduled", "draft", "published", "failed"] as const).map((k) => (counts[k] ? <span key={k}><Badge tone={STATUS_TONE[k]}>{counts[k]} {COUNT_LABEL[k][counts[k] === 1 ? 0 : 1]}</Badge></span> : null))}
        {!shown.length ? <span>Nada planificado en este período.</span> : null}
      </p>

      {view === "month" ? (
        <>
          <div className={s.month} role="grid" aria-label={`Calendario de ${title}`} data-testid="cal-month">
            {WEEKDAYS.map((d) => <div key={d} className={s.weekday} role="columnheader">{d}</div>)}
            {days.map((d) => {
              const list = byDay.get(d) ?? [];
              const outside = d.slice(0, 7) !== anchor.slice(0, 7);
              const past = d < today;
              return (
                <div
                  key={d}
                  role="gridcell"
                  className={`${s.cell} ${outside ? s.outside : ""} ${d === today ? s.today : ""} ${d === selected ? s.selected : ""} ${past ? s.past : ""}`}
                  onDragOver={dragOver}
                  onDragLeave={dragLeave}
                  onDrop={(e) => drop(e, d)}
                  onClick={(e) => {
                    if (e.target !== e.currentTarget) return;
                    setSelected(d);
                    if (!past && window.matchMedia("(min-width: 721px)").matches) create(d);
                  }}
                  data-date={d}
                >
                  <button type="button" className={s.dayNum} onClick={() => setSelected(d)} aria-label={dayLabel(d)}>{Number(d.slice(8))}</button>
                  {!past ? <button type="button" className={s.addBtn} onClick={() => create(d)} aria-label={`Nuevo post el ${dayLabel(d)}`}><Icon name="plus" /></button> : null}
                  <div className={s.cellPosts}>
                    {list.slice(0, 3).map((p) => <PostChip key={p.id} post={p} onOpen={open} />)}
                    {list.length > 3 ? <button type="button" className={s.more} onClick={() => setSelected(d)}>+{list.length - 3} más</button> : null}
                  </div>
                  {list.length ? <span className={s.dots} aria-hidden="true">{list.slice(0, 4).map((p) => <i key={p.id} className={s[`dot_${p.status}`]} />)}</span> : null}
                </div>
              );
            })}
          </div>
          <section className={s.agenda} aria-label={`Posts del ${dayLabel(selected)}`}>
            <div className={s.agendaHead}>
              <h3>{dayLabel(selected)}</h3>
              {selected >= today ? <button type="button" className={btn.plain} onClick={() => create(selected)}><Icon name="plus" /> Agregar</button> : null}
            </div>
            {(byDay.get(selected) ?? []).length ? <PostRows posts={byDay.get(selected) ?? []} onOpen={open} /> : <p className={s.hint}>Sin posts este día.</p>}
          </section>
        </>
      ) : view === "week" ? (
        <div className={s.weekScroll} data-testid="cal-week" ref={weekRef}>
          <div className={s.week}>
            <div className={s.corner} />
            {days.map((d, i) => (
              <div key={d} className={`${s.weekHead} ${d === today ? s.todayHead : ""}`}>
                <span>{WEEKDAYS[i]}</span>
                <strong>{Number(d.slice(8))}</strong>
              </div>
            ))}
            {HOURS.map((h) => (
              <div key={h} className={s.hourRow}>
                <div className={s.hourLabel} data-hour={h}>{String(h).padStart(2, "0")}:00</div>
                {days.map((d) => {
                  const list = (byDay.get(d) ?? []).filter((p) => Number(utcToLocal(p.scheduled_at)?.time.slice(0, 2)) === h);
                  const past = d < today;
                  return (
                    <div
                      key={d}
                      className={`${s.slot} ${past ? s.past : ""}`}
                      onDragOver={dragOver}
                      onDragLeave={dragLeave}
                      onDrop={(e) => drop(e, d, h)}
                      onClick={(e) => {
                        if (e.target === e.currentTarget && !past) create(d, `${String(h).padStart(2, "0")}:00`);
                      }}
                      data-slot={`${d} ${h}`}
                    >
                      {list.map((p) => <PostChip key={p.id} post={p} onOpen={open} />)}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className={s.list} data-testid="cal-list">
          {days.filter((d) => byDay.has(d)).map((d) => (
            <section key={d} className={s.listDay}>
              <h3 className={d === today ? s.todayText : undefined}>{dayLabel(d)}{d === today ? " · hoy" : ""}</h3>
              <PostRows posts={byDay.get(d) ?? []} onOpen={open} />
            </section>
          ))}
          {!shown.length ? <EmptyState title="Nada planificado" action={<button type="button" className={btn.primary} onClick={() => create(today)}>Nuevo post</button>}>Sube fotos, escribe el texto y elige el día: se publican solos.</EmptyState> : null}
        </div>
      )}

      {undated.length ? (
        <section className={s.agenda} aria-label="Borradores sin fecha">
          <div className={s.agendaHead}><h3>Borradores sin fecha</h3></div>
          <PostRows posts={undated} onOpen={open} />
        </section>
      ) : null}

      {editing ? <Composer key={editing.post?.id ?? "new"} post={editing.post} defaults={{ date: editing.date || today, time: editing.time || DEFAULT_TIME }} status={status} onClose={() => setEditing(null)} onChanged={refresh} /> : null}
      {bulk ? <BulkDialog today={today} onClose={() => setBulk(false)} onDone={refresh} /> : null}
    </div>
  );
}

function shiftMonth(date: string, n: number): string {
  const [y, m] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function PostChip({ post, onOpen }: { post: CalendarPost; onOpen: (p: CalendarPost) => void }) {
  const l = utcToLocal(post.scheduled_at);
  const movable = MOVABLE.has(post.status);
  return (
    <button
      type="button"
      className={`${s.chip} ${s[`chip_${post.status}`]}`}
      draggable={movable}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-post", post.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onOpen(post)}
      title={`${KIND_LABEL[post.kind]} · ${STATUS_LABEL[post.status]}${post.caption ? ` · ${post.caption.slice(0, 80)}` : ""}`}
      data-testid="cal-chip"
      data-post={post.id}
    >
      {post.thumbUrl ? <img src={post.thumbUrl} alt="" className={s.chipThumb} loading="lazy" /> : <span className={s.chipThumb} />}
      <span className={s.chipTime}>{l?.time ?? "--:--"}</span>
      <span className={s.chipText}>{post.caption.split("\n")[0] || KIND_LABEL[post.kind]}</span>
    </button>
  );
}

function PostRows({ posts, onOpen }: { posts: CalendarPost[]; onOpen: (p: CalendarPost) => void }) {
  return (
    <ul className={s.rows}>
      {posts.map((p) => {
        const l = utcToLocal(p.scheduled_at);
        return (
          <li key={p.id}>
            <button type="button" className={s.row} onClick={() => onOpen(p)} data-testid="cal-row" data-post={p.id}>
              {p.thumbUrl ? <img src={p.thumbUrl} alt="" loading="lazy" /> : <span className={s.noImg} />}
              <span className={s.rowTime}>{l?.time ?? "Sin hora"}<small>{KIND_LABEL[p.kind]}{p.media.length > 1 ? ` · ${p.media.length}` : ""}</small></span>
              <span className={s.rowText}>{p.caption.split("\n")[0] || <em>Sin texto</em>}{p.status === "failed" && p.last_error ? <small className={s.rowErr}>{p.last_error}</small> : null}</span>
              <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------ varias fotos repartidas en días ------------------------------ */

function BulkDialog({ today, onClose, onDone }: { today: string; onClose: () => void; onDone: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [start, setStart] = useState(addDays(today, 1));
  const [time, setTime] = useState(DEFAULT_TIME);
  const [every, setEvery] = useState(1);
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [busy, startT] = useTransition();
  const slots = spreadSchedule(start, time, files.length, every);

  const run = (intent: "draft" | "schedule") =>
    startT(async () => {
      const items: Array<{ postId: string; media: ScheduledMedia }> = [];
      for (const [i, f] of files.entries()) {
        setProgress(`Subiendo ${i + 1} de ${files.length}…`);
        const r = await uploadToPost(null, [f]);
        if (!r.ok || !r.media[0]) {
          toast(r.ok ? `${f.name}: no se pudo leer.` : r.message, "error");
          for (const it of items) void discardCalendarUpload(it.postId);
          setProgress(null);
          return;
        }
        items.push({ postId: r.postId, media: r.media[0] });
      }
      setProgress("Creando posts…");
      const r = await bulkCreateCalendarPosts({ items, start, time, everyDays: every, caption, hashtags, intent });
      setProgress(null);
      toast(r.message, r.ok ? "ok" : "error");
      if (r.ok) {
        onDone();
        onClose();
      }
    });

  return (
    <Sheet
      title="Subir varias fotos y repartir en días"
      onClose={onClose}
      testId="cal-bulk-sheet"
      footer={
        <>
          {progress ? <span className={s.hint} role="status">{progress}</span> : null}
          <span className={s.footSpacer} />
          <button type="button" className={btn.secondary} onClick={() => run("draft")} disabled={busy || !files.length}>Crear como borradores</button>
          <button type="button" className={btn.primary} onClick={() => run("schedule")} disabled={busy || !files.length || start < today}>Programar {files.length || ""}</button>
        </>
      }
    >
      <p className={s.hint}>Cada foto (o video) queda como un post, uno por día a la misma hora. Después puedes editar cada uno en el calendario.</p>
      <label className={s.drop}>
        <span><strong>{files.length ? `${files.length} archivo${files.length > 1 ? "s" : ""}` : "Elige las fotos"}</strong><br />JPG, PNG, WEBP · MP4/MOV para reels (máx. 31)</span>
        <input type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 31))} />
      </label>
      <div className={s.row3}>
        <label className={s.field}><span>Desde</span><input type="date" value={start} min={today} onChange={(e) => setStart(e.target.value)} /></label>
        <label className={s.field}><span>Hora (Chile)</span><input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} /></label>
        <label className={s.field}><span>Cada</span><select value={every} onChange={(e) => setEvery(Number(e.target.value))}>{[1, 2, 3, 7].map((n) => <option key={n} value={n}>{n === 1 ? "1 día" : `${n} días`}</option>)}</select></label>
      </div>
      <label className={s.field}><span>Texto para todos (opcional)</span><textarea rows={3} value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
      <label className={s.field}><span>Hashtags para todos (opcional)</span><input value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#AllisterEyewear" /></label>
      {files.length ? (
        <ol className={s.plan}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span>{f.name}</span>
              <small>{slots[i] ? `${WEEKDAYS[weekdayOf(slots[i].date)]} ${shortDay(slots[i].date)} · ${slots[i].time}` : ""}</small>
            </li>
          ))}
        </ol>
      ) : null}
    </Sheet>
  );
}
