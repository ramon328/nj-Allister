import type { ScheduledKind, ScheduledMedia, ScheduledStatus } from "@/lib/supabase/database.types";

/* Calendario de publicaciones: reglas puras compartidas por servidor, cliente y pruebas (sin dependencias de servidor). */

export const CAL_TZ = "America/Santiago";
export const CAL_BUCKET = "social";
export const CAPTION_MAX = 2200;
export const HASHTAG_MAX = 30;
export const MEDIA_MAX = 10;
export const MAX_ATTEMPTS = 3;
/** El bucket `social` acepta hasta 80 MB por archivo. */
export const VIDEO_MAX_BYTES = 80 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
/** Un post vencido hace más de esto no se publica solo al reconectar: se marca para reprogramar. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export const STATUS_LABEL: Record<ScheduledStatus, string> = {
  draft: "Borrador",
  scheduled: "Programado",
  publishing: "Publicando…",
  published: "Publicado",
  failed: "Falló",
  canceled: "Cancelado",
};
export const STATUS_TONE: Record<ScheduledStatus, "neutral" | "info" | "warn" | "ok" | "bad"> = {
  draft: "neutral",
  scheduled: "info",
  publishing: "warn",
  published: "ok",
  failed: "bad",
  canceled: "neutral",
};
export const KIND_LABEL: Record<ScheduledKind, string> = { feed: "Post", carousel: "Carrusel", reel: "Reel", story: "Historia" };

/* ------------------------------ zona horaria ------------------------------ */

const pad2 = (n: number) => String(n).padStart(2, "0");
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const isDateStr = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const isTimeStr = (s: string) => TIME_RE.test(s);

/** Partes de la hora local en `tz` para un instante. */
export function zonedParts(at: Date, tz = CAL_TZ): { date: string; time: string; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(at);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}`, weekday: wd < 0 ? 0 : wd };
}

/** Desfase (ms) de `tz` respecto de UTC en ese instante (Chile: -3 h en verano, -4 h en invierno). */
export function tzOffsetMs(at: Date, tz = CAL_TZ): number {
  const p = zonedParts(at, tz);
  const [y, m, d] = p.date.split("-").map(Number);
  const [hh, mm] = p.time.split(":").map(Number);
  const asUtc = Date.UTC(y, m - 1, d, hh, mm);
  return asUtc - Math.floor(at.getTime() / 60_000) * 60_000;
}

/**
 * Fecha y hora "de pared" en `tz` → instante UTC. Dos pasadas para cruzar bien el cambio de horario.
 * Una hora que no existe (salto de septiembre en Chile) cae en la primera hora válida siguiente.
 */
export function zonedToUtc(date: string, time: string, tz = CAL_TZ): Date | null {
  if (!isDateStr(date) || !isTimeStr(time)) return null;
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const naive = Date.UTC(y, m - 1, d, hh, mm);
  const o1 = tzOffsetMs(new Date(naive), tz);
  const a = naive - o1;
  const o2 = tzOffsetMs(new Date(a), tz);
  if (o2 === o1) return new Date(a);
  const b = naive - o2;
  const matches = (t: number) => {
    const p = zonedParts(new Date(t), tz);
    return p.date === date && p.time === time;
  };
  if (matches(b)) return new Date(b);
  if (matches(a)) return new Date(a);
  // Hora inexistente (salto): la primera hora válida después.
  return new Date(Math.max(a, b));
}

/** ISO → { date, time } en hora de Chile (para inputs date/time). */
export function utcToLocal(iso: string | null | undefined, tz = CAL_TZ): { date: string; time: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = zonedParts(d, tz);
  return { date: p.date, time: p.time };
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Lunes = 0 … domingo = 6 de una fecha de calendario. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** Los 7 días (lunes a domingo) de la semana que contiene `date`. */
export function weekOf(date: string): string[] {
  const monday = addDays(date, -weekdayOf(date));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Grilla del mes (6 semanas, lunes primero) que contiene `date`. */
export function monthGrid(date: string): string[] {
  const first = `${date.slice(0, 7)}-01`;
  const start = addDays(first, -weekdayOf(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Rango UTC [desde, hasta) para pedir a la base los posts de unos días de calendario en Chile. */
export function utcRange(fromDate: string, toDateExclusive: string, tz = CAL_TZ): { from: string; to: string } {
  return { from: zonedToUtc(fromDate, "00:00", tz)!.toISOString(), to: zonedToUtc(toDateExclusive, "00:00", tz)!.toISOString() };
}

/** "Subir varias fotos y repartir en días": una por día (o cada N días) desde `start` a la hora `time`. */
export function spreadSchedule(start: string, time: string, count: number, everyDays = 1): Array<{ date: string; time: string }> {
  const step = Math.max(1, Math.min(30, Math.round(everyDays)));
  return Array.from({ length: Math.max(0, count) }, (_, i) => ({ date: addDays(start, i * step), time }));
}

/* ------------------------------ reintentos ------------------------------ */

/** Espera antes del reintento N (1 = primer fallo). null = no hay más reintentos. */
export function backoffMinutes(attempts: number): number | null {
  if (attempts >= MAX_ATTEMPTS) return null;
  return [5, 15, 45][Math.max(0, attempts - 1)] ?? 45;
}

/** Qué pasa con un post cuyo intento N falló: vuelve a programarse con espera, o queda "Falló". */
export function failureOutcome(attempts: number, now: Date): { status: "scheduled"; next_attempt_at: string } | { status: "failed"; next_attempt_at: null } {
  const wait = backoffMinutes(attempts);
  return wait === null ? { status: "failed", next_attempt_at: null } : { status: "scheduled", next_attempt_at: new Date(now.getTime() + wait * 60_000).toISOString() };
}

/* ------------------------------ texto ------------------------------ */

const HASHTAG_RE = /#[\p{L}\p{N}_]+/gu;

export function countHashtags(...texts: string[]): number {
  return texts.reduce((n, t) => n + (t.match(HASHTAG_RE)?.length ?? 0), 0);
}

/** Normaliza la caja de hashtags: separa por espacios/comas y agrega # si falta. */
export function normalizeHashtags(raw: string): string {
  return raw
    .split(/[\s,]+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => (w.startsWith("#") ? w : `#${w}`))
    .filter((w) => /^#[\p{L}\p{N}_]+$/u.test(w))
    .join(" ");
}

/** Texto final que se publica: texto + línea en blanco + hashtags. */
export function composeCaption(caption: string, hashtags: string): string {
  const c = caption.trim();
  const h = hashtags.trim();
  return c && h ? `${c}\n\n${h}` : c || h;
}

/** Largo como lo cuenta Instagram (puntos de código: un emoji simple cuenta como 1). */
export const igLength = (s: string) => [...s].length;

export const UTM = { utm_source: "instagram", utm_medium: "organic", utm_campaign: "calendario" } as const;

export function productLink(siteUrl: string, slug: string): string {
  const u = new URL(`/lentes/${encodeURIComponent(slug)}`, siteUrl.replace(/\/+$/, "") + "/");
  for (const [k, v] of Object.entries(UTM)) u.searchParams.set(k, v);
  return u.toString();
}

/** Bloque que agrega "Insertar producto" al texto del post. */
export function productSnippet(p: { name: string; priceLabel: string; url: string }): string {
  return `${p.name} · ${p.priceLabel}\n${p.url}`;
}

/* ------------------------------ archivos y proporciones ------------------------------ */

export function uploadKind(name: string, type: string): { kind: "image" | "video"; ext: string; mime: string } | null {
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(name)?.[1] ?? "").toLowerCase();
  if (ext === "mp4" || type === "video/mp4") return { kind: "video", ext: "mp4", mime: "video/mp4" };
  if (ext === "mov" || type === "video/quicktime") return { kind: "video", ext: "mov", mime: "video/quicktime" };
  if (ext === "jpg" || ext === "jpeg" || type === "image/jpeg") return { kind: "image", ext: "jpg", mime: "image/jpeg" };
  if (ext === "png" || type === "image/png") return { kind: "image", ext: "png", mime: "image/png" };
  if (ext === "webp" || type === "image/webp") return { kind: "image", ext: "webp", mime: "image/webp" };
  return null;
}

/** Tipo sugerido según lo que se subió: 1 video → reel, 1 foto → post, varios → carrusel. */
export function inferKind(items: Array<Pick<ScheduledMedia, "type">>): ScheduledKind {
  if (items.length > 1) return "carousel";
  return items[0]?.type === "video" ? "reel" : "feed";
}

/** Proporciones que Instagram acepta en el feed (4:5 vertical a 1.91:1 horizontal). */
export const FEED_MIN = 0.8;
export const FEED_MAX = 1.91;
export const VERTICAL = 9 / 16;

const close = (a: number, b: number, tol = 0.02) => Math.abs(a - b) <= tol;

/**
 * Caja a la que se ajusta una foto con bordes blancos antes de publicar (null = se publica tal cual).
 * Feed/carrusel: entre 4:5 y 1.91:1. Historia: 9:16. En carrusel todas toman la proporción de la primera
 * (Instagram recorta las demás a esa).
 */
export function padTarget(kind: ScheduledKind, w: number, h: number, firstRatio?: number): { width: number; height: number } | null {
  if (!(w > 0 && h > 0)) return null;
  const r = w / h;
  if (kind === "story") return close(r, VERTICAL, 0.03) ? null : { width: 1080, height: 1920 };
  if (kind === "carousel" && firstRatio !== undefined) {
    const target = Math.min(FEED_MAX, Math.max(FEED_MIN, firstRatio));
    if (close(r, target)) return null;
    return target >= 1 ? { width: 1440, height: Math.round(1440 / target) } : { width: 1080, height: Math.round(1080 / target) };
  }
  if (r < FEED_MIN) return { width: 1080, height: 1350 };
  if (r > FEED_MAX) return { width: 1440, height: 754 };
  return null;
}

export type Check = { errors: string[]; warnings: string[] };

/** Revisa fotos/video según el tipo. Errores bloquean "Programar"; avisos solo informan. */
export function checkMedia(kind: ScheduledKind, items: ScheduledMedia[]): Check {
  const errors: string[] = [];
  const warnings: string[] = [];
  const videos = items.filter((i) => i.type === "video");
  if (!items.length) errors.push("Sube al menos una foto o un video.");
  if (items.length > MEDIA_MAX) errors.push(`Máximo ${MEDIA_MAX} archivos.`);
  if (kind === "feed" && (items.length !== 1 || videos.length)) errors.push(items.length > 1 ? "Con varias fotos elige Carrusel." : "Un video se publica como Reel.");
  if (kind === "reel" && (items.length !== 1 || videos.length !== 1)) errors.push("Un reel lleva un solo video.");
  if (kind === "story" && items.length !== 1) errors.push("Una historia lleva una sola foto o video.");
  if (kind === "carousel" && items.length < 2) errors.push("Un carrusel lleva entre 2 y 10 archivos.");

  for (const [i, it] of items.entries()) {
    const n = items.length > 1 ? ` (archivo ${i + 1})` : "";
    if (it.type === "video") {
      if (it.codec && it.codec !== "h264" && it.codec !== "hevc") errors.push(`El video${n} no está en H.264/HEVC: expórtalo como MP4 (H.264).`);
      const d = it.duration ?? 0;
      if (kind === "reel" && d && (d < 3 || d > 900)) errors.push(`El reel debe durar entre 3 segundos y 15 minutos${n}.`);
      if ((kind === "story" || kind === "carousel") && d > 60) errors.push(`Los videos de historias y carruseles duran máximo 60 segundos${n}.`);
      const r = it.width && it.height ? it.width / it.height : 0;
      if ((kind === "reel" || kind === "story") && r && !close(r, VERTICAL, 0.03)) warnings.push(`El video${n} no es vertical 9:16: Instagram lo mostrará con bordes o recortado.`);
    } else {
      const first = items[0];
      const target = padTarget(kind, it.width, it.height, kind === "carousel" && first ? first.width / first.height : undefined);
      if (target) warnings.push(`La foto${n} se ajustará con bordes blancos a ${target.width}×${target.height} (${kind === "story" ? "9:16" : "proporción permitida por Instagram"}).`);
    }
  }
  return { errors, warnings };
}

/** Todo lo que se revisa antes de programar (o publicar ahora). */
export function validateForSchedule(p: { kind: ScheduledKind; media: ScheduledMedia[]; caption: string; hashtags: string; scheduledAt: Date | null; now?: Date }): Check {
  const { errors, warnings } = checkMedia(p.kind, p.media);
  const text = composeCaption(p.caption, p.hashtags);
  if (igLength(text) > CAPTION_MAX) errors.push(`El texto con hashtags tiene ${igLength(text)} caracteres (máx. ${CAPTION_MAX}).`);
  const tags = countHashtags(p.caption, p.hashtags);
  if (tags > HASHTAG_MAX) errors.push(`Tiene ${tags} hashtags (máx. ${HASHTAG_MAX}).`);
  if (p.kind === "story" && text) warnings.push("Las historias no llevan texto: el texto no se publicará.");
  if (!p.scheduledAt) errors.push("Elige fecha y hora.");
  else if (p.scheduledAt.getTime() < (p.now ?? new Date()).getTime() - 60_000) errors.push("La hora ya pasó: elige una hora futura o usa Publicar ahora.");
  return { errors, warnings };
}

/** Busca el códec en los bytes de un MP4/MOV (caja avc1/hvc1…). null si no se reconoce. */
export function detectVideoCodec(bytes: Uint8Array): "h264" | "hevc" | "vp9" | "av1" | null {
  const tags: Array<[string, "h264" | "hevc" | "vp9" | "av1"]> = [["avc1", "h264"], ["avc3", "h264"], ["hvc1", "hevc"], ["hev1", "hevc"], ["vp09", "vp9"], ["av01", "av1"]];
  const codes = tags.map(([t]) => [...t].map((c) => c.charCodeAt(0)));
  for (let i = 0; i + 4 <= bytes.length; i++) {
    for (let k = 0; k < codes.length; k++) {
      const c = codes[k];
      if (bytes[i] === c[0] && bytes[i + 1] === c[1] && bytes[i + 2] === c[2] && bytes[i + 3] === c[3]) return tags[k][1];
    }
  }
  return null;
}

/** Ruta propia del post en el bucket: scheduled/<id>/<archivo> (sin subcarpetas ni ".."). */
export function ownsPath(postId: string, path: string): boolean {
  const prefix = `scheduled/${postId}/`;
  return path.startsWith(prefix) && !path.includes("..") && /^[\w.-]{1,80}$/.test(path.slice(prefix.length));
}
