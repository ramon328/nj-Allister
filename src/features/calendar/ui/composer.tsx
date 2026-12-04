"use client";
/* eslint-disable @next/next/no-img-element -- vistas previas locales (blob:) y miniaturas chicas del bucket: next/image no aporta aquí. */
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Badge, Banner } from "@/components/ui";
import { btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";
import { toast } from "@/features/admin/ui/toast";
import { useConfirm } from "@/features/admin/ui/confirm";
import type { ScheduledKind, ScheduledMedia } from "@/lib/supabase/database.types";
import {
  calendarProductsByIds,
  cancelCalendarPost,
  deleteCalendarPost,
  discardCalendarUpload,
  duplicateCalendarPost,
  publishCalendarPostNow,
  retryCalendarPost,
  saveCalendarPost,
  searchCalendarProducts,
  suggestCalendarCaption,
  type CalProduct,
} from "../actions";
import type { CalendarPost, PublishStatus } from "../server";
import { CAPTION_MAX, composeCaption, countHashtags, HASHTAG_MAX, igLength, inferKind, KIND_LABEL, MEDIA_MAX, normalizeHashtags, productSnippet, STATUS_LABEL, STATUS_TONE, utcToLocal, validateForSchedule, zonedToUtc } from "../shared";
import { uploadToPost } from "./media-client";
import s from "./calendar.module.css";

const KINDS: ScheduledKind[] = ["feed", "carousel", "reel", "story"];
const KIND_HINT: Record<ScheduledKind, string> = {
  feed: "1 foto · 4:5 vertical ideal",
  carousel: "2 a 10 fotos o videos",
  reel: "1 video vertical 9:16 (MP4)",
  story: "1 foto o video 9:16, sin texto",
};
const ASPECT: Record<ScheduledKind, string> = { feed: "4 / 5", carousel: "4 / 5", reel: "9 / 16", story: "9 / 16" };

export function Sheet({ title, onClose, children, footer, testId, meta }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode; testId: string; meta?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={s.sheet} aria-labelledby={`${testId}-title`} onCancel={(e) => { e.preventDefault(); onClose(); }} data-testid={testId}>
      <header className={s.sheetHead}>
        <div className={s.sheetTitleRow}>
          <h2 id={`${testId}-title`} className={s.sheetTitle}>{title}</h2>
          {meta}
        </div>
        <button type="button" className={s.iconBtn} onClick={onClose} aria-label="Cerrar"><Icon name="close" /></button>
      </header>
      <div className={s.sheetBody}>{children}</div>
      <footer className={s.sheetFoot}>{footer}</footer>
    </dialog>
  );
}

type Props = {
  post: CalendarPost | null;
  defaults: { date: string; time: string };
  status: PublishStatus;
  onClose: () => void;
  onChanged: () => void;
};

/** Hoja lateral para crear o editar un post: archivos, texto, productos, fecha y acciones. */
export function Composer({ post, defaults, status, onClose, onChanged }: Props) {
  const local = utcToLocal(post?.scheduled_at);
  const [id, setId] = useState<string | null>(post?.id ?? null);
  const [kind, setKind] = useState<ScheduledKind>(post?.kind ?? "feed");
  const [kindTouched, setKindTouched] = useState(Boolean(post));
  const [media, setMedia] = useState<ScheduledMedia[]>(post?.media ?? []);
  const [previews, setPreviews] = useState<Record<string, string>>(() => Object.fromEntries((post?.media ?? []).map((m, i) => [m.path, m.type === "image" ? (post?.mediaUrls[i] ?? "") : (post?.thumbUrl ?? "")])));
  const [posterPath, setPosterPath] = useState<string | null>(null);
  const [caption, setCaption] = useState(post?.caption ?? "");
  const [hashtags, setHashtags] = useState(post?.hashtags ?? "");
  const [date, setDate] = useState(local?.date ?? defaults.date);
  const [time, setTime] = useState(local?.time ?? defaults.time);
  const [productIds, setProductIds] = useState<string[]>(post?.product_ids ?? []);
  const [products, setProducts] = useState<CalProduct[]>([]);
  const [toSocial, setToSocial] = useState(post?.create_social_post ?? true);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<CalProduct[]>([]);
  const [idea, setIdea] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busy, start] = useTransition();
  const [saved, setSaved] = useState(Boolean(post));
  const captionRef = useRef<HTMLTextAreaElement>(null);
  const { confirm, dialog } = useConfirm();

  const readOnly = post?.status === "published" || post?.status === "publishing";
  const tagsNorm = normalizeHashtags(hashtags);
  const total = igLength(composeCaption(caption, tagsNorm));
  const tagCount = countHashtags(caption, tagsNorm);
  const when = zonedToUtc(date, time);
  const check = validateForSchedule({ kind, media, caption, hashtags: tagsNorm, scheduledAt: when });

  useEffect(() => {
    if (!post?.product_ids.length) return;
    let alive = true;
    void calendarProductsByIds(post.product_ids).then((p) => alive && setProducts(p));
    return () => {
      alive = false;
    };
  }, [post]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!q.trim()) return setResults([]);
      void searchCalendarProducts(q).then(setResults);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  async function addFiles(list: FileList | null) {
    const files = [...(list ?? [])];
    if (!files.length) return;
    if (media.length + files.length > MEDIA_MAX) return toast(`Máximo ${MEDIA_MAX} archivos por post.`, "error");
    setUploading(true);
    const r = await uploadToPost(id, files);
    setUploading(false);
    if (!r.ok) return toast(r.message, "error");
    setId(r.postId);
    const next = [...media, ...r.media];
    setMedia(next);
    setPreviews((p) => ({ ...p, ...r.previews }));
    if (r.posterPath) setPosterPath(r.posterPath);
    if (!kindTouched || (kind !== "story" && kind !== inferKind(next))) setKind(kind === "story" && next.length === 1 ? "story" : inferKind(next));
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= media.length) return;
    const next = [...media];
    [next[i], next[j]] = [next[j], next[i]];
    setMedia(next);
  }

  function removeAt(i: number) {
    const next = media.filter((_, k) => k !== i);
    setMedia(next);
    if (!kindTouched && next.length) setKind(inferKind(next));
  }

  function insertProduct(p: CalProduct) {
    const snippet = productSnippet({ name: p.name, priceLabel: p.priceLabel, url: p.link });
    const el = captionRef.current;
    const at = el ? el.selectionStart : caption.length;
    const before = caption.slice(0, at).replace(/\s*$/, "");
    const after = caption.slice(at).replace(/^\s*/, "");
    setCaption(`${before}${before ? "\n\n" : ""}${snippet}${after ? `\n\n${after}` : ""}`);
    if (!productIds.includes(p.id)) {
      setProductIds([...productIds, p.id].slice(0, 10));
      setProducts([...products, p]);
    }
    setQ("");
    setResults([]);
  }

  function suggest() {
    start(async () => {
      const r = await suggestCalendarCaption({ kind, product_ids: productIds, idea, current: caption });
      if (!r.ok || !r.data) return void toast(r.message, "error");
      setCaption(r.data.caption);
      if (r.data.hashtags) setHashtags(r.data.hashtags);
      toast(r.message);
    });
  }

  async function persist(intent: "draft" | "schedule"): Promise<string | null> {
    const postId = id ?? crypto.randomUUID();
    const r = await saveCalendarPost({ id: postId, kind, media, posterPath, caption, hashtags, product_ids: productIds, date: date && time ? date : "", time: date && time ? time : "", create_social_post: toSocial, intent });
    if (!r.ok) {
      toast(r.message, "error");
      return null;
    }
    setId(postId);
    setSaved(true);
    setPosterPath(null);
    if (r.warnings?.length) toast(r.warnings[0]);
    return postId;
  }

  const save = (intent: "draft" | "schedule") =>
    start(async () => {
      const pid = await persist(intent);
      if (!pid) return;
      toast(intent === "schedule" ? "Post programado." : "Borrador guardado.");
      onChanged();
      onClose();
    });

  // La confirmación va FUERA de la transición: dentro, su estado no se mostraría hasta terminar.
  const publishNow = async () => {
    const ok = await confirm({ title: "¿Publicar ahora en Instagram?", body: <p>Se publica de inmediato en <strong>@{status.igUsername}</strong>. No se puede deshacer desde el panel.</p>, confirmLabel: "Publicar ahora" });
    if (!ok) return;
    start(async () => {
      const pid = await persist("draft");
      if (!pid) return;
      const r = await publishCalendarPostNow(pid);
      toast(r.message, r.ok ? "ok" : "error");
      onChanged();
      if (r.ok) onClose();
    });
  };

  const act = async (fn: (id: string) => Promise<{ ok: boolean; message: string }>, ask?: { title: string; body: string; label: string; danger?: boolean }) => {
    if (!post) return;
    if (ask && !(await confirm({ title: ask.title, body: <p>{ask.body}</p>, confirmLabel: ask.label, danger: ask.danger }))) return;
    start(async () => {
      const r = await fn(post.id);
      toast(r.message, r.ok ? "ok" : "error");
      if (r.ok) {
        onChanged();
        onClose();
      }
    });
  };

  function close() {
    // Archivos subidos a un post que nunca se guardó: se borran.
    if (id && !saved) void discardCalendarUpload(id);
    onClose();
  }

  const preview = media[0] ? previews[media[0].path] : null;
  const title = post ? (readOnly ? KIND_LABEL[post.kind] : "Editar post") : "Nuevo post";
  const footer = readOnly ? (
    <>
      {post?.permalink ? <a className={btn.secondary} href={post.permalink} target="_blank" rel="noopener">Ver en Instagram <Icon name="external" /></a> : null}
      <span className={s.footSpacer} />
      <button type="button" className={btn.plain} onClick={() => act(deleteCalendarPost, { title: "¿Quitar del calendario?", body: "Se borra del calendario y sus archivos. No se borra de Instagram.", label: "Quitar", danger: true })} disabled={busy || post?.status === "publishing"}>Quitar del calendario</button>
      <button type="button" className={btn.secondary} onClick={() => act(duplicateCalendarPost)} disabled={busy}>Duplicar</button>
    </>
  ) : (
    <>
      {post ? (
        <details className={s.moreMenuWrap}>
          <summary className={btn.plain}>Más <Icon name="chevron" className={s.chev} /></summary>
          <div className={s.moreMenu} role="menu">
            <button type="button" role="menuitem" onClick={() => act(duplicateCalendarPost)}>Duplicar</button>
            {post.status === "scheduled" ? <button type="button" role="menuitem" onClick={() => act(cancelCalendarPost, { title: "¿Cancelar este post?", body: "No se publicará. Queda en el calendario como cancelado y puedes reactivarlo.", label: "Cancelar post" })}>Cancelar post</button> : null}
            <button type="button" role="menuitem" className={s.danger} onClick={() => act(deleteCalendarPost, { title: "¿Eliminar este post?", body: "Se borran el post y sus archivos. No se puede deshacer.", label: "Eliminar", danger: true })}>Eliminar</button>
          </div>
        </details>
      ) : null}
      <span className={s.footSpacer} />
      <button type="button" className={btn.secondary} onClick={() => save("draft")} disabled={busy || uploading} data-testid="cal-save-draft">Guardar borrador</button>
      {status.canPublish ? <button type="button" className={btn.secondary} onClick={publishNow} disabled={busy || uploading || check.errors.some((e) => !e.includes("hora"))}>Publicar ahora</button> : null}
      <button type="button" className={btn.primary} onClick={() => save("schedule")} disabled={busy || uploading || check.errors.length > 0} data-testid="cal-schedule">{busy ? "Guardando…" : "Programar"}</button>
    </>
  );

  return (
    <Sheet title={title} onClose={close} footer={footer} testId="cal-composer" meta={post ? <Badge tone={STATUS_TONE[post.status]}>{STATUS_LABEL[post.status]}</Badge> : null}>
      {dialog}
      {post?.status === "failed" && post.last_error ? (
        <div className={s.failBox}>
          <Banner tone="error">No se pudo publicar: {post.last_error}</Banner>
          <button type="button" className={btn.secondary} onClick={() => act(retryCalendarPost)} disabled={busy}>Reintentar</button>
        </div>
      ) : null}
      {post?.status === "canceled" ? (
        <div className={s.failBox}>
          <Banner tone="info">Cancelado: no se publicará.</Banner>
          <button type="button" className={btn.secondary} onClick={() => act(retryCalendarPost)} disabled={busy}>Reactivar</button>
        </div>
      ) : null}
      {post?.status === "scheduled" && post.last_error ? <Banner tone="warn">Falló el intento {post.attempts} de 3 ({post.last_error}). Se reintenta solo.</Banner> : null}
      {post?.status === "publishing" ? <Banner tone="info">Publicando: Instagram está procesando los archivos. Esto puede tardar unos minutos.</Banner> : null}

      <div className={s.composer}>
        <div className={s.previewCol}>
          <div className={s.phone} style={{ aspectRatio: ASPECT[kind] }}>
            {preview ? <img src={preview} alt="" className={s.phoneImg} /> : <span className={s.phoneEmpty}><Icon name="plus" />Sin archivos</span>}
            {media.length > 1 ? <span className={s.phoneCount}>1/{media.length}</span> : null}
            {media[0]?.type === "video" ? <span className={s.phonePlay} aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M7 5v10l8-5z" /></svg></span> : null}
          </div>
          {kind !== "story" && (caption || tagsNorm) ? <p className={s.phoneCaption}>{composeCaption(caption, tagsNorm).slice(0, 140)}{total > 140 ? "… más" : ""}</p> : null}
        </div>

        <div className={s.fields}>
          <fieldset className={s.group} disabled={readOnly}>
            <legend>Archivos</legend>
            {media.length ? (
              <ol className={s.mediaList}>
                {media.map((m, i) => (
                  <li key={m.path}>
                    {previews[m.path] ? <img src={previews[m.path]} alt="" /> : <span className={s.noImg} />}
                    <span className={s.mediaMeta}>
                      <strong>{m.type === "video" ? "Video" : "Foto"} {i + 1}</strong>
                      <small>{m.width && m.height ? `${m.width}×${m.height}` : "medidas desconocidas"}{m.duration ? ` · ${Math.round(m.duration)} s` : ""}{m.codec ? ` · ${m.codec.toUpperCase()}` : ""}</small>
                    </span>
                    {!readOnly ? (
                      <span className={s.mediaBtns}>
                        <button type="button" className={s.iconBtn} onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir"><Icon name="arrow-left" className={s.up} /></button>
                        <button type="button" className={s.iconBtn} onClick={() => move(i, 1)} disabled={i === media.length - 1} aria-label="Bajar"><Icon name="arrow-right" className={s.up} /></button>
                        <button type="button" className={s.iconBtn} onClick={() => removeAt(i)} aria-label="Quitar"><Icon name="close" /></button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : null}
            {!readOnly && media.length < MEDIA_MAX ? (
              <label className={s.drop}>
                <span><strong>{uploading ? "Subiendo…" : media.length ? "Agregar más" : "Sube fotos o un video"}</strong><br />JPG, PNG o WEBP (máx. 20 MB) · MP4 o MOV en H.264 (máx. 80 MB)</span>
                <input type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} disabled={uploading} data-testid="cal-file" />
              </label>
            ) : null}
            {media.length ? (
              <ul className={s.checks}>
                {check.errors.filter((e) => !e.includes("hora") && !e.includes("hashtag") && !e.includes("caracteres")).map((e) => <li key={e} className={s.checkErr}>{e}</li>)}
                {check.warnings.map((w) => <li key={w} className={s.checkWarn}>{w}</li>)}
              </ul>
            ) : null}
          </fieldset>

          <fieldset className={s.group} disabled={readOnly}>
            <legend>Tipo</legend>
            <div className={s.kinds} role="radiogroup" aria-label="Tipo de publicación">
              {KINDS.map((k) => (
                <label key={k} className={`${s.kind} ${kind === k ? s.kindOn : ""}`}>
                  <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => { setKind(k); setKindTouched(true); }} />
                  <strong>{KIND_LABEL[k]}</strong>
                  <small>{KIND_HINT[k]}</small>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className={s.group} disabled={readOnly}>
            <legend>Texto</legend>
            <label className={s.field}>
              <span className={s.fieldHead}>Texto del post <small className={total > CAPTION_MAX ? s.over : ""}>{total.toLocaleString("es-CL")} / {CAPTION_MAX.toLocaleString("es-CL")}</small></span>
              <textarea ref={captionRef} rows={7} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Primera línea que detenga el scroll…" data-testid="cal-caption" />
            </label>
            <label className={s.field}>
              <span className={s.fieldHead}>Hashtags <small className={tagCount > HASHTAG_MAX ? s.over : ""}>{tagCount} / {HASHTAG_MAX}</small></span>
              <input value={hashtags} onChange={(e) => setHashtags(e.target.value)} onBlur={() => setHashtags(normalizeHashtags(hashtags))} placeholder="#AllisterEyewear #lentesdesol" />
            </label>
            <div className={s.aiRow}>
              <input value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="Idea para la IA (opcional): verano, regalo, nuevo modelo…" aria-label="Idea para la sugerencia" />
              <button type="button" className={btn.secondary} onClick={suggest} disabled={busy}><Icon name="spark" /> Sugerir texto</button>
            </div>
          </fieldset>

          <fieldset className={s.group} disabled={readOnly}>
            <legend>Productos</legend>
            {products.length ? (
              <div className={s.pchips}>
                {products.filter((p) => productIds.includes(p.id)).map((p) => (
                  <span key={p.id} className={s.pchip}>
                    {p.name}
                    {!readOnly ? <button type="button" onClick={() => setProductIds(productIds.filter((x) => x !== p.id))} aria-label={`Quitar ${p.name}`}><Icon name="close" /></button> : null}
                  </span>
                ))}
              </div>
            ) : null}
            <label className={s.field}>
              <span className={s.fieldHead}>Insertar producto <small>agrega nombre, precio y link con UTM al texto</small></span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o SKU" />
            </label>
            {results.length ? (
              <div className={s.results}>
                {results.map((p) => (
                  <button key={p.id} type="button" onClick={() => insertProduct(p)}>
                    {p.image_url ? <img src={p.image_url} alt="" /> : <span className={s.noImg} />}
                    <span>{p.name} <small>{p.priceLabel}{p.active ? "" : " · oculto"}</small></span>
                  </button>
                ))}
              </div>
            ) : null}
            <label className={s.switch}>
              <input type="checkbox" checked={toSocial} onChange={(e) => setToSocial(e.target.checked)} />
              <span>Agregar a Contenido social al publicar<small>Queda oculto y vinculado a estos productos; lo muestras en la tienda cuando quieras.</small></span>
            </label>
          </fieldset>

          <fieldset className={s.group} disabled={readOnly}>
            <legend>Cuándo</legend>
            <div className={s.row2}>
              <label className={s.field}><span>Día</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="cal-date" /></label>
              <label className={s.field}><span>Hora (Chile)</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} step={300} data-testid="cal-time" /></label>
            </div>
            {check.errors.filter((e) => e.includes("hora") || e.includes("hashtag") || e.includes("caracteres")).map((e) => <p key={e} className={s.checkErr}>{e}</p>)}
            {!status.canPublish ? <p className={s.hint}>Instagram no está conectado: puedes programar igual y se publicará solo cuando lo conectes (si no pasaron más de 24 horas).</p> : null}
          </fieldset>
        </div>
      </div>
    </Sheet>
  );
}
