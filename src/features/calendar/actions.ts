"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatCLP } from "@/lib/format";
import { deepseekConfigured, deepseekErrorMessage, streamChat } from "@/lib/ai/deepseek";
import type { ScheduledMedia, ScheduledPostRow } from "@/lib/supabase/database.types";
import { rateAllow } from "@/features/assistant/server/guard";
import { calendarPublishStatus, copyCalendarFiles, getCalendarPost, makeThumb, removeCalendarFiles, runPublisher, siteUrl } from "./server";
import { CAL_BUCKET, CAL_TZ, CAPTION_MAX, IMAGE_MAX_BYTES, MEDIA_MAX, normalizeHashtags, ownsPath, productLink, spreadSchedule, uploadKind, validateForSchedule, VIDEO_MAX_BYTES, zonedToUtc, inferKind } from "./shared";

export type CalResult<T = undefined> = { ok: true; message: string; data?: T; warnings?: string[] } | { ok: false; message: string; errors?: string[] };

const PATH = "/admin/canales/calendario";
const FORBIDDEN = { ok: false as const, message: "No tienes permiso." };
const uuid = z.uuid();
const storage = () => createAdminClient().storage.from(CAL_BUCKET);

async function admin() {
  try {
    return await assertAdmin();
  } catch {
    return null;
  }
}

/* ---------------- subida: URLs firmadas (los archivos no pasan por la función) ---------------- */

const fileReq = z.object({ name: z.string().min(1).max(200), size: z.number().int().min(1), type: z.string().max(80) });

export type PreparedCalUpload = { postId: string; uploads: Array<{ name: string; path: string; url: string }>; poster: { path: string; url: string } | null };

/** Prepara la subida de archivos a scheduled/<postId>/. Sin postId se reserva uno nuevo (post por crear). */
export async function prepareCalendarUpload(postId: string | null, files: Array<z.input<typeof fileReq>>, withPoster = false): Promise<CalResult<PreparedCalUpload>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  const parsed = z.array(fileReq).min(1).max(MEDIA_MAX).safeParse(files);
  if (!parsed.success) return { ok: false, message: `Sube entre 1 y ${MEDIA_MAX} archivos.` };
  if (postId !== null && !uuid.safeParse(postId).success) return { ok: false, message: "Post inválido." };
  for (const f of parsed.data) {
    const k = uploadKind(f.name, f.type);
    if (!k) return { ok: false, message: `${f.name}: usa JPG, PNG o WEBP para fotos y MP4 o MOV para video.` };
    if (f.size > (k.kind === "video" ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES)) return { ok: false, message: `${f.name} pesa demasiado (video máx. 80 MB, foto máx. 20 MB).` };
  }
  if (!(await rateAllow(`calendario-subir:${me.id}`, 60, 10, 600))) return { ok: false, message: "Demasiadas subidas seguidas. Espera unos minutos." };
  const id = postId ?? crypto.randomUUID();
  const uploads: PreparedCalUpload["uploads"] = [];
  for (const f of parsed.data) {
    const k = uploadKind(f.name, f.type)!;
    const path = `scheduled/${id}/m-${crypto.randomUUID().slice(0, 8)}.${k.ext}`;
    const { data, error } = await storage().createSignedUploadUrl(path);
    if (error || !data) return { ok: false, message: "No se pudo preparar la subida. Intenta de nuevo." };
    uploads.push({ name: f.name, path, url: data.signedUrl });
  }
  let poster: PreparedCalUpload["poster"] = null;
  if (withPoster) {
    const path = `scheduled/${id}/poster-${crypto.randomUUID().slice(0, 8)}.png`;
    const { data } = await storage().createSignedUploadUrl(path);
    if (data) poster = { path, url: data.signedUrl };
  }
  return { ok: true, message: "Listo para subir.", data: { postId: id, uploads, poster } };
}

/* ---------------- guardar (crear o editar) ---------------- */

const mediaSchema = z.object({
  path: z.string().max(300),
  type: z.enum(["image", "video"]),
  width: z.number().int().min(0).max(20_000),
  height: z.number().int().min(0).max(20_000),
  duration: z.number().min(0).max(4 * 3600).optional(),
  codec: z.string().max(10).optional(),
});

const saveSchema = z.object({
  id: uuid,
  kind: z.enum(["feed", "carousel", "reel", "story"]),
  media: z.array(mediaSchema).max(MEDIA_MAX),
  posterPath: z.string().max(300).nullable().default(null),
  caption: z.string().max(CAPTION_MAX).default(""),
  hashtags: z.string().max(CAPTION_MAX).default(""),
  product_ids: z.array(uuid).max(10).default([]),
  date: z.string().max(10).default(""),
  time: z.string().max(5).default(""),
  create_social_post: z.boolean().default(true),
  intent: z.enum(["draft", "schedule"]),
});
export type SaveCalendarInput = z.input<typeof saveSchema>;

const EDITABLE: ScheduledPostRow["status"][] = ["draft", "scheduled", "failed", "canceled"];

/** Rutas que de verdad están en el bucket (lo que no llegó se descarta). */
async function presentPaths(id: string): Promise<Set<string>> {
  const { data } = await storage().list(`scheduled/${id}`, { limit: 100 });
  return new Set((data ?? []).map((o) => `scheduled/${id}/${o.name}`));
}

export async function saveCalendarPost(input: SaveCalendarInput): Promise<CalResult<{ id: string }>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  if (!d.media.every((m) => ownsPath(d.id, m.path)) || (d.posterPath && !ownsPath(d.id, d.posterPath))) return { ok: false, message: "Archivos inválidos." };

  const db = createAdminClient();
  const current = await getCalendarPost(d.id);
  if (current && !EDITABLE.includes(current.status)) return { ok: false, message: current.status === "published" ? "Este post ya se publicó: no se puede editar (duplícalo para reutilizarlo)." : "Se está publicando ahora: espera un momento." };

  const present = await presentPaths(d.id);
  const media: ScheduledMedia[] = d.media.filter((m) => present.has(m.path));
  if (media.length < d.media.length) return { ok: false, message: "Algún archivo no terminó de subir. Revisa tu conexión y vuelve a intentarlo." };

  const when = d.date && d.time ? zonedToUtc(d.date, d.time, CAL_TZ) : null;
  if ((d.date || d.time) && !when) return { ok: false, message: "Fecha u hora inválida." };
  const hashtags = normalizeHashtags(d.hashtags);
  const check = validateForSchedule({ kind: d.kind, media, caption: d.caption, hashtags, scheduledAt: when });
  if (d.intent === "schedule" && check.errors.length) return { ok: false, message: check.errors[0], errors: check.errors };

  const patch: Partial<ScheduledPostRow> = {
    kind: d.kind,
    media,
    caption: d.caption.trim(),
    hashtags,
    product_ids: [...new Set(d.product_ids)],
    scheduled_at: when?.toISOString() ?? null,
    timezone: CAL_TZ,
    status: d.intent === "schedule" ? "scheduled" : "draft",
    create_social_post: d.create_social_post,
    updated_by: me.id,
    attempts: 0,
    next_attempt_at: null,
    last_error: null,
    claimed_at: null,
  };
  // El contenedor creado con el contenido anterior ya no sirve, salvo que se haya pedido publicarlo
  // (podría haberse publicado): ese se conserva para que el motor lo verifique y nunca duplique.
  if (current && !current.publish_requested_at) patch.container_id = null;

  const firstChanged = !current || current.media[0]?.path !== media[0]?.path || Boolean(d.posterPath) || !current.thumb_path;
  if (firstChanged) patch.thumb_path = media.length ? await makeThumb({ id: d.id, media }, d.posterPath && present.has(d.posterPath) ? d.posterPath : null) : null;

  const { error } = current ? await db.from("scheduled_posts").update(patch).eq("id", d.id) : await db.from("scheduled_posts").insert({ ...patch, id: d.id, channel: "instagram", created_by: me.id });
  if (error) {
    console.error("[calendario] guardar", error.message);
    return { ok: false, message: "No se pudo guardar el post." };
  }
  // Archivos que quedaron fuera (fotos quitadas, portadas viejas).
  const keep = new Set([...media.map((m) => m.path), patch.thumb_path ?? current?.thumb_path ?? ""]);
  const orphans = [...present].filter((p) => !keep.has(p) && !/\/ig-\d+\.jpg$/.test(p));
  if (orphans.length) await storage().remove(orphans);
  revalidatePath(PATH);
  return { ok: true, message: d.intent === "schedule" ? "Post programado." : "Borrador guardado.", data: { id: d.id }, warnings: check.warnings };
}

/* ---------------- mover, duplicar, cancelar, reintentar, eliminar ---------------- */

export async function rescheduleCalendarPost(id: string, date: string, time: string): Promise<CalResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Post inválido." };
  const when = zonedToUtc(date, time, CAL_TZ);
  if (!when) return { ok: false, message: "Fecha u hora inválida." };
  const cur = await getCalendarPost(id);
  if (!cur) return { ok: false, message: "El post ya no existe." };
  if (!["draft", "scheduled", "failed"].includes(cur.status)) return { ok: false, message: "Solo se mueven borradores y posts programados." };
  if (cur.status !== "draft" && when.getTime() < Date.now() - 60_000) return { ok: false, message: "Esa hora ya pasó. Elige una hora futura." };
  const patch: Partial<ScheduledPostRow> = { scheduled_at: when.toISOString(), updated_by: me.id, next_attempt_at: null };
  if (cur.status === "failed") Object.assign(patch, { status: "scheduled", attempts: 0, last_error: null });
  const { error } = await createAdminClient().from("scheduled_posts").update(patch).eq("id", id).in("status", ["draft", "scheduled", "failed"]);
  if (error) return { ok: false, message: "No se pudo mover el post." };
  revalidatePath(PATH);
  return { ok: true, message: `Movido al ${when.toLocaleString("es-CL", { timeZone: CAL_TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.` };
}

export async function duplicateCalendarPost(id: string): Promise<CalResult<{ id: string }>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Post inválido." };
  const cur = await getCalendarPost(id);
  if (!cur) return { ok: false, message: "El post ya no existe." };
  const newId = crypto.randomUUID();
  const map = await copyCalendarFiles(id, newId, [...cur.media.map((m) => m.path), ...(cur.thumb_path ? [cur.thumb_path] : [])]);
  const media = cur.media.filter((m) => map.has(m.path)).map((m) => ({ ...m, path: map.get(m.path)! }));
  const nextDay = cur.scheduled_at ? new Date(new Date(cur.scheduled_at).getTime() + 86_400_000).toISOString() : null;
  const { error } = await createAdminClient()
    .from("scheduled_posts")
    .insert({
      id: newId,
      channel: cur.channel,
      kind: cur.kind,
      media,
      thumb_path: cur.thumb_path ? (map.get(cur.thumb_path) ?? null) : null,
      caption: cur.caption,
      hashtags: cur.hashtags,
      product_ids: cur.product_ids,
      scheduled_at: nextDay,
      timezone: cur.timezone,
      status: "draft",
      create_social_post: cur.create_social_post,
      created_by: me.id,
      updated_by: me.id,
    });
  if (error) {
    await removeCalendarFiles(newId);
    return { ok: false, message: "No se pudo duplicar." };
  }
  revalidatePath(PATH);
  return { ok: true, message: "Duplicado como borrador (un día después).", data: { id: newId } };
}

export async function cancelCalendarPost(id: string): Promise<CalResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Post inválido." };
  const { data, error } = await createAdminClient().from("scheduled_posts").update({ status: "canceled", updated_by: me.id, next_attempt_at: null }).eq("id", id).in("status", ["draft", "scheduled", "failed"]).select("id");
  if (error || !data?.length) return { ok: false, message: "No se pudo cancelar (¿ya se está publicando o se publicó?)." };
  revalidatePath(PATH);
  return { ok: true, message: "Post cancelado: no se publicará." };
}

export async function retryCalendarPost(id: string): Promise<CalResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Post inválido." };
  const cur = await getCalendarPost(id);
  if (!cur || !["failed", "canceled"].includes(cur.status)) return { ok: false, message: "Solo se reintentan posts fallidos o cancelados." };
  const check = validateForSchedule({ kind: cur.kind, media: cur.media, caption: cur.caption, hashtags: cur.hashtags, scheduledAt: new Date(Math.max(Date.now(), new Date(cur.scheduled_at ?? 0).getTime())) });
  if (check.errors.length) return { ok: false, message: check.errors[0], errors: check.errors };
  const at = cur.scheduled_at && new Date(cur.scheduled_at).getTime() > Date.now() ? cur.scheduled_at : new Date(Date.now() + 60_000).toISOString();
  const { error } = await createAdminClient().from("scheduled_posts").update({ status: "scheduled", attempts: 0, last_error: null, next_attempt_at: null, claimed_at: null, scheduled_at: at, updated_by: me.id }).eq("id", id);
  if (error) return { ok: false, message: "No se pudo reintentar." };
  revalidatePath(PATH);
  return { ok: true, message: at === cur.scheduled_at ? "Vuelve a estar programado." : "Se reintentará en los próximos minutos." };
}

export async function deleteCalendarPost(id: string): Promise<CalResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Post inválido." };
  const { data, error } = await createAdminClient().from("scheduled_posts").delete().eq("id", id).neq("status", "publishing").select("id");
  if (error || !data?.length) return { ok: false, message: "No se pudo eliminar (¿se está publicando?)." };
  await removeCalendarFiles(id).catch((e: unknown) => console.error("[calendario] borrar archivos", e instanceof Error ? e.message : e));
  revalidatePath(PATH);
  return { ok: true, message: "Post eliminado del calendario." };
}

/** Descarta archivos subidos a un post que nunca se guardó (cerrar el editor sin guardar). */
export async function discardCalendarUpload(id: string): Promise<void> {
  const me = await admin();
  if (!me || !uuid.safeParse(id).success) return;
  if (await getCalendarPost(id)) return;
  await removeCalendarFiles(id);
}

/* ---------------- publicar ahora ---------------- */

export async function publishCalendarPostNow(id: string): Promise<CalResult<{ permalink: string | null }>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Post inválido." };
  const status = await calendarPublishStatus();
  if (!status.canPublish) return { ok: false, message: `Conecta Instagram para publicar: ${status.reason ?? ""}` };
  const cur = await getCalendarPost(id);
  if (!cur) return { ok: false, message: "Guarda el post primero." };
  if (!["draft", "scheduled", "failed"].includes(cur.status)) return { ok: false, message: cur.status === "published" ? "Ya está publicado." : "Ya se está publicando." };
  const check = validateForSchedule({ kind: cur.kind, media: cur.media, caption: cur.caption, hashtags: cur.hashtags, scheduledAt: new Date() });
  if (check.errors.length) return { ok: false, message: check.errors[0], errors: check.errors };
  if (!(await rateAllow(`ig_publish:${me.id}`, 5, 60, 20))) return { ok: false, message: "Demasiadas publicaciones seguidas. Espera un rato." };
  const { error } = await createAdminClient().from("scheduled_posts").update({ status: "scheduled", scheduled_at: new Date().toISOString(), attempts: cur.status === "failed" ? 0 : cur.attempts, next_attempt_at: null, last_error: null, updated_by: me.id }).eq("id", id).in("status", ["draft", "scheduled", "failed"]);
  if (error) return { ok: false, message: "No se pudo publicar." };
  const r = await runPublisher({ source: "panel", deadline: Date.now() + 100_000, onlyId: id, actor: { id: me.id, email: me.email } });
  revalidatePath(PATH);
  const after = await getCalendarPost(id);
  if (after?.status === "published") return { ok: true, message: "Publicado en Instagram.", data: { permalink: after.permalink } };
  if (after?.status === "publishing") return { ok: true, message: "Instagram está procesando el video. Se publicará solo en unos minutos.", data: { permalink: null } };
  return { ok: false, message: after?.last_error ?? r.message };
}

/* ---------------- varias fotos repartidas en días ---------------- */

const bulkSchema = z.object({
  items: z.array(z.object({ postId: uuid, media: mediaSchema })).min(1).max(31),
  start: z.string().max(10),
  time: z.string().max(5),
  everyDays: z.number().int().min(1).max(30).default(1),
  caption: z.string().max(CAPTION_MAX).default(""),
  hashtags: z.string().max(CAPTION_MAX).default(""),
  intent: z.enum(["draft", "schedule"]),
});

export async function bulkCreateCalendarPosts(input: z.input<typeof bulkSchema>): Promise<CalResult<{ created: number }>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  const parsed = bulkSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  if (!d.items.every((i) => ownsPath(i.postId, i.media.path))) return { ok: false, message: "Archivos inválidos." };
  const slots = spreadSchedule(d.start, d.time, d.items.length, d.everyDays);
  const hashtags = normalizeHashtags(d.hashtags);
  let created = 0;
  const problems: string[] = [];
  for (const [i, it] of d.items.entries()) {
    const when = zonedToUtc(slots[i].date, slots[i].time, CAL_TZ);
    const kind = inferKind([it.media]);
    const check = validateForSchedule({ kind, media: [it.media], caption: d.caption, hashtags, scheduledAt: when });
    const schedule = d.intent === "schedule" && !check.errors.length;
    if (d.intent === "schedule" && check.errors.length) problems.push(`${slots[i].date}: ${check.errors[0]}`);
    const present = await presentPaths(it.postId);
    if (!present.has(it.media.path)) {
      problems.push(`${slots[i].date}: el archivo no terminó de subir.`);
      continue;
    }
    const thumb = await makeThumb({ id: it.postId, media: [it.media] }, null);
    const { error } = await createAdminClient().from("scheduled_posts").insert({
      id: it.postId,
      channel: "instagram",
      kind,
      media: [it.media],
      thumb_path: thumb,
      caption: d.caption.trim(),
      hashtags,
      scheduled_at: when?.toISOString() ?? null,
      timezone: CAL_TZ,
      status: schedule ? "scheduled" : "draft",
      created_by: me.id,
      updated_by: me.id,
    });
    if (error) problems.push(`${slots[i].date}: no se pudo guardar.`);
    else created++;
  }
  revalidatePath(PATH);
  if (!created) return { ok: false, message: problems[0] ?? "No se creó ningún post.", errors: problems };
  return { ok: true, message: `${created} post${created === 1 ? "" : "s"} creado${created === 1 ? "" : "s"}${problems.length ? ` (${problems.length} quedaron como borrador o con problemas)` : ""}.`, data: { created }, warnings: problems };
}

/* ---------------- productos e IA ---------------- */

export type CalProduct = { id: string; name: string; sku: string; slug: string; price_clp: number; image_url: string | null; active: boolean; link: string; priceLabel: string };

export async function searchCalendarProducts(q: string): Promise<CalProduct[]> {
  const me = await admin();
  if (!me) return [];
  const term = String(q ?? "").trim().replace(/[%_,()]/g, " ").slice(0, 60);
  let query = createAdminClient().from("products").select("id, name, sku, slug, price_clp, image_url, active").order("active", { ascending: false }).order("name").limit(12);
  if (term) query = query.or(`name.ilike.%${term}%,sku.ilike.%${term}%,model_code.ilike.%${term}%`);
  const { data } = await query;
  return (data ?? []).map((p) => ({ ...p, link: productLink(siteUrl(), p.slug), priceLabel: formatCLP(p.price_clp) }));
}

export async function calendarProductsByIds(ids: string[]): Promise<CalProduct[]> {
  const me = await admin();
  if (!me) return [];
  const parsed = z.array(uuid).max(10).safeParse(ids);
  if (!parsed.success || !parsed.data.length) return [];
  const { data } = await createAdminClient().from("products").select("id, name, sku, slug, price_clp, image_url, active").in("id", parsed.data);
  return (data ?? []).map((p) => ({ ...p, link: productLink(siteUrl(), p.slug), priceLabel: formatCLP(p.price_clp) }));
}

const aiSchema = z.object({
  kind: z.enum(["feed", "carousel", "reel", "story"]),
  product_ids: z.array(uuid).max(10).default([]),
  idea: z.string().max(500).default(""),
  current: z.string().max(CAPTION_MAX).default(""),
});

/** Sugerencia de texto con DeepSeek, en español de Chile y sin muletillas de IA. El admin la revisa. */
export async function suggestCalendarCaption(input: z.input<typeof aiSchema>): Promise<CalResult<{ caption: string; hashtags: string }>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!deepseekConfigured()) return { ok: false, message: "La IA no está configurada en el servidor." };
  const parsed = aiSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Datos inválidos." };
  if (!(await rateAllow(`calendario-ia:${me.id}`, 15, 10, 150))) return { ok: false, message: "Demasiadas sugerencias seguidas. Espera unos minutos." };
  const d = parsed.data;
  const { data: prods } = d.product_ids.length ? await createAdminClient().from("products").select("name, price_clp, kind, color_label, description").in("id", d.product_ids) : { data: [] };
  const list = (prods ?? []).map((p) => `- ${p.name} (${formatCLP(p.price_clp)}${p.color_label ? `, ${p.color_label}` : ""}): ${(p.description ?? "").slice(0, 200)}`).join("\n");
  const system = [
    "Escribes textos para el Instagram de Allister Eyewear, marca chilena de lentes de sol, ópticos y de lectura.",
    "Español de Chile natural, cercano y con estilo; tuteo. Frases cortas. Máximo 2 emojis, solo si suman.",
    "Prohibido sonar a IA: nada de '¡Descubre!', 'eleva tu estilo', 'no es solo X, es Y', 'sumérgete', 'imprescindible', guiones largos, ni listas con viñetas.",
    "Primera línea = gancho que detenga el scroll. Cierra con una llamada a la acción simple (link en la bio, escríbenos por DM).",
    "No inventes precios, descuentos ni características que no estén en los datos.",
    'Responde SOLO JSON: {"caption":"…","hashtags":"#uno #dos …"} con 5 a 12 hashtags relevantes en español (incluye #AllisterEyewear). Caption máx. 900 caracteres.',
  ].join("\n");
  const user = `Tipo de publicación: ${d.kind}.\n${list ? `Productos:\n${list}\n` : ""}${d.idea ? `Idea del dueño: ${d.idea}\n` : ""}${d.current ? `Borrador actual (mejóralo sin cambiar el sentido):\n"""${d.current.slice(0, 1200)}"""` : ""}`;
  try {
    let content = "";
    for await (const ev of streamChat({ messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.8, maxTokens: 700, signal: AbortSignal.timeout(30_000) })) {
      if (ev.type === "done") content = ev.content;
    }
    const m = /\{[\s\S]*\}/.exec(content);
    const out = m ? (JSON.parse(m[0]) as { caption?: unknown; hashtags?: unknown }) : null;
    const caption = typeof out?.caption === "string" ? out.caption.replace(/\s*—\s*/g, ", ").trim().slice(0, 1500) : "";
    if (!caption) return { ok: false, message: "La IA no devolvió un texto útil. Intenta de nuevo." };
    return { ok: true, message: "Sugerencia lista: revísala antes de programar.", data: { caption, hashtags: normalizeHashtags(typeof out?.hashtags === "string" ? out.hashtags : "") } };
  } catch (e) {
    return { ok: false, message: deepseekErrorMessage(e) };
  }
}
