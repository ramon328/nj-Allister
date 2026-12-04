import "server-only";
import sharp from "sharp";
import { revalidateTag } from "next/cache";
import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAuthError, PUBLISH_SCOPES } from "@/lib/meta/graph";
import { IG_PUBLISH_QUOTA, igPublishingQuota, type IgItem } from "@/lib/meta/publish";
import type { Json, ScheduledPostRow } from "@/lib/supabase/database.types";
import { getMetaConnection, getMetaToken, markNeedsReconnect, metaErrorMessage, metaSetup } from "@/features/meta/server";
import { storeWebp } from "@/features/social/server";
import { SOCIAL_TAG } from "@/features/social/queries";
import { advancePost, type EnginePost } from "./engine";
import { CAL_BUCKET, composeCaption, KIND_LABEL, padTarget } from "./shared";

/* Calendario: lecturas del panel, miniaturas y el motor que publica lo programado (cron o "Publicar ahora").
   Todo con service role: el llamador ya verificó admin (o es el cron con CRON_SECRET). */

const storage = () => createAdminClient().storage.from(CAL_BUCKET);
export const publicUrl = (path: string | null | undefined): string | null => (path ? storage().getPublicUrl(path).data.publicUrl : null);

export type CalendarPost = ScheduledPostRow & { thumbUrl: string | null; mediaUrls: string[] };

const withUrls = (r: ScheduledPostRow): CalendarPost => ({ ...r, thumbUrl: publicUrl(r.thumb_path), mediaUrls: r.media.map((m) => publicUrl(m.path) ?? "") });

/** Posts con hora dentro del rango + borradores sin fecha. Excluye cancelados salvo que se pidan. */
export async function listCalendarPosts(range: { from: string; to: string }, opts: { includeCanceled?: boolean } = {}): Promise<{ posts: CalendarPost[]; undated: CalendarPost[] }> {
  const db = createAdminClient();
  let q = db.from("scheduled_posts").select("*").gte("scheduled_at", range.from).lt("scheduled_at", range.to).order("scheduled_at").limit(500);
  if (!opts.includeCanceled) q = q.neq("status", "canceled");
  const [inRange, noDate] = await Promise.all([q, db.from("scheduled_posts").select("*").is("scheduled_at", null).neq("status", "canceled").order("created_at", { ascending: false }).limit(100)]);
  if (inRange.error) throw new Error(inRange.error.message);
  return { posts: (inRange.data ?? []).map(withUrls), undated: (noDate.data ?? []).map(withUrls) };
}

export async function getCalendarPost(id: string): Promise<ScheduledPostRow | null> {
  const { data } = await createAdminClient().from("scheduled_posts").select("*").eq("id", id).maybeSingle();
  return data;
}

export type PublishStatus = { canPublish: boolean; reason: string | null; igUsername: string | null };

/** ¿Se puede publicar en Instagram ahora? (banner del calendario y motor). Nunca lanza. */
export async function calendarPublishStatus(): Promise<PublishStatus> {
  if (!metaSetup().cfg) return { canPublish: false, reason: "La app de Meta no está configurada en el servidor.", igUsername: null };
  const { conn } = await getMetaConnection().catch(() => ({ conn: null }));
  if (!conn?.hasToken || !conn.fb_user_id) return { canPublish: false, reason: "Instagram aún no está conectado.", igUsername: null };
  if (conn.needs_reconnect) return { canPublish: false, reason: "La conexión con Meta expiró: vuelve a conectar.", igUsername: conn.ig_username };
  if (!conn.ig_user_id) return { canPublish: false, reason: "Falta elegir la cuenta de Instagram de Allister en Canales de ventas → Facebook & Instagram.", igUsername: null };
  if (!conn.granted_scopes.some((s) => (PUBLISH_SCOPES as readonly string[]).includes(s))) return { canPublish: false, reason: "Falta el permiso para publicar contenido: reconecta Meta y acéptalo.", igUsername: conn.ig_username };
  return { canPublish: true, reason: null, igUsername: conn.ig_username };
}

/* ------------------------------ archivos ------------------------------ */

async function download(path: string): Promise<Buffer | null> {
  const { data } = await storage().download(path);
  return data ? Buffer.from(await data.arrayBuffer()) : null;
}

/** Miniatura del calendario (webp 480 px): de la primera foto o de la portada que sube el navegador para videos. */
export async function makeThumb(post: Pick<ScheduledPostRow, "id" | "media">, posterPath: string | null): Promise<string | null> {
  const src = posterPath ?? post.media.find((m) => m.type === "image")?.path ?? null;
  if (!src) return null;
  const buf = await download(src);
  if (!buf) return null;
  return storeWebp(`scheduled/${post.id}/thumb.webp`, buf, 480);
}

/** Borra la carpeta del post en el bucket. */
export async function removeCalendarFiles(id: string): Promise<void> {
  const folder = `scheduled/${id}`;
  const { data } = await storage().list(folder, { limit: 100 });
  if (data?.length) await storage().remove(data.map((o) => `${folder}/${o.name}`));
}

/** Copia los archivos de un post a otro (Duplicar). Devuelve el mapa ruta vieja → nueva. */
export async function copyCalendarFiles(fromId: string, toId: string, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const p of paths) {
    const to = p.replace(`scheduled/${fromId}/`, `scheduled/${toId}/`);
    const { error } = await storage().copy(p, to);
    if (!error) out.set(p, to);
  }
  return out;
}

/** Instagram solo acepta JPEG por URL pública: cada foto se convierte (y se ajusta con bordes si hace falta). */
async function prepareItems(post: EnginePost): Promise<IgItem[]> {
  const items: IgItem[] = [];
  const firstImg = post.media[0];
  const firstRatio = firstImg && firstImg.width && firstImg.height ? firstImg.width / firstImg.height : undefined;
  for (const [i, m] of post.media.entries()) {
    if (m.type === "video") {
      const url = publicUrl(m.path);
      if (!url) throw new Error("No se encontró el video.");
      items.push({ url, type: "video" });
      continue;
    }
    const buf = await download(m.path);
    if (!buf) throw new Error(`No se pudo leer la foto ${i + 1} del almacenamiento.`);
    const img = sharp(buf, { limitInputPixels: 60_000_000 }).rotate();
    const meta = await img.metadata();
    const oriented = (meta.orientation ?? 1) >= 5;
    const w = (oriented ? meta.height : meta.width) ?? m.width;
    const h = (oriented ? meta.width : meta.height) ?? m.height;
    const target = padTarget(post.kind, w, h, post.kind === "carousel" && i > 0 ? firstRatio : undefined);
    const pipeline = target ? img.resize({ ...target, fit: "contain", background: "#ffffff" }) : img.resize({ width: 1440, height: 1800, fit: "inside", withoutEnlargement: true });
    const jpeg = await pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    const path = `scheduled/${post.id}/ig-${i}.jpg`;
    const { error } = await storage().upload(path, jpeg, { contentType: "image/jpeg", upsert: true, cacheControl: "3600" });
    if (error) throw new Error(`No se pudo preparar la foto ${i + 1}: ${error.message}`);
    items.push({ url: `${publicUrl(path)}?v=${Date.now()}`, type: "image" });
  }
  return items;
}

/* ------------------------------ auditoría ------------------------------ */

type Actor = { id: string; email: string } | null;

async function audit(actor: Actor, source: "panel" | "cron", summary: string, args: Json, ok: boolean, result: Json) {
  const { error } = await createAdminClient()
    .from("admin_audit_log")
    .insert({ user_id: actor?.id ?? null, user_email: actor?.email ?? "cron", source, tool: "publicar_programado", summary: summary.slice(0, 300), args, ok, result });
  if (error) console.error("[calendario] auditoría", error.message);
}

/* ------------------------------ Contenido social ------------------------------ */

/**
 * Tras publicar: crea la publicación en Contenido social (OCULTA, vinculada a los productos) para poder
 * mostrar el reel en la tienda cuando el admin lo active. external_id = ig_<id>, igual que la sincronización
 * diaria con Meta: nunca se duplica.
 */
async function createSocialPost(post: ScheduledPostRow, mediaId: string, permalink: string | null): Promise<string | null> {
  const db = createAdminClient();
  const ext = `ig_${mediaId}`;
  const { data: existing } = await db.from("social_posts").select("id").eq("external_id", ext).maybeSingle();
  if (existing) return existing.id;
  const folder = `calendario/${post.id}`;
  const video = post.media.find((m) => m.type === "video") ?? null;
  let video_path: string | null = null;
  if (video) {
    const to = `${folder}/video.${video.path.split(".").pop() ?? "mp4"}`;
    const { error } = await storage().copy(video.path, to);
    if (!error) video_path = to;
  }
  const image_paths: string[] = [];
  for (const [i, m] of post.media.filter((x) => x.type === "image").entries()) {
    const buf = await download(m.path);
    const p = buf ? await storeWebp(`${folder}/img-${i}.webp`, buf) : null;
    if (p) image_paths.push(p);
  }
  let poster_path: string | null = null;
  if (post.thumb_path) {
    const buf = await download(post.thumb_path);
    if (buf) poster_path = await storeWebp(`${folder}/poster.webp`, buf, 720);
  }
  const { data: row, error } = await db
    .from("social_posts")
    .insert({
      source: "instagram",
      external_id: ext,
      media_type: video && post.kind !== "carousel" ? "video" : image_paths.length > 1 || post.kind === "carousel" ? "carousel" : "image",
      permalink,
      caption: composeCaption(post.caption, post.hashtags).slice(0, 2200),
      posted_at: new Date().toISOString(),
      video_path,
      poster_path: poster_path ?? image_paths[0] ?? null,
      image_paths,
      visible: false,
      suggested_product_ids: post.product_ids.slice(0, 5),
      sync_note: "Creado desde el Calendario.",
      updated_by: post.updated_by,
    })
    .select("id")
    .single();
  if (error || !row) {
    console.error("[calendario] contenido social", error?.message);
    return null;
  }
  if (post.product_ids.length) {
    await db.from("social_post_products").insert(post.product_ids.slice(0, 8).map((pid, i) => ({ post_id: row.id, product_id: pid, position: i, is_primary: i === 0 })));
  }
  return row.id;
}

/* ------------------------------ motor ------------------------------ */

export type PublisherReport = { ok: boolean; message: string; claimed: number; published: number; pending: number; failed: number; retrying: number };

/**
 * Publica lo que toca: toma atómicamente los posts vencidos (máx. 5 por ejecución y nunca más que la
 * cuota de 100 por 24 h de Instagram) y los avanza. Sin Instagram conectado no toma nada: los posts
 * quedan programados y se publican cuando se conecte (si no pasaron más de 24 h).
 */
export async function runPublisher(opts: { source: "panel" | "cron"; deadline: number; onlyId?: string; actor?: Actor }): Promise<PublisherReport> {
  const empty = { claimed: 0, published: 0, pending: 0, failed: 0, retrying: 0 };
  const status = await calendarPublishStatus();
  if (!status.canPublish) return { ok: false, message: status.reason ?? "Instagram no está conectado.", ...empty };
  const { conn } = await getMetaConnection();
  const token = await getMetaToken();
  const cfg = metaSetup().cfg;
  if (!conn?.ig_user_id || !token || !cfg) return { ok: false, message: "Instagram no está conectado.", ...empty };
  const igUserId = conn.ig_user_id;

  let room = 5;
  try {
    const q = await igPublishingQuota(cfg, token, igUserId);
    room = Math.min(5, Math.max(0, (q.total || IG_PUBLISH_QUOTA) - q.used));
  } catch (e) {
    if (isAuthError(e)) {
      await markNeedsReconnect(e instanceof Error ? e.message : "Token inválido");
      return { ok: false, message: metaErrorMessage(e), ...empty };
    }
    // Sin lectura de cuota se sigue con el tope propio (5 por ejecución).
  }
  if (room <= 0) return { ok: false, message: "Se alcanzó el límite de Instagram (100 publicaciones en 24 horas). Se reintenta en la próxima ejecución.", ...empty };

  const db = createAdminClient();
  const { data: claimed, error } = await db.rpc("claim_scheduled_posts", { p_limit: opts.onlyId ? 1 : room, p_stale_minutes: 6, p_only: opts.onlyId ?? null });
  if (error) return { ok: false, message: `No se pudieron tomar los posts: ${error.message}`, ...empty };
  const rows = claimed ?? [];
  const r: PublisherReport = { ok: true, message: "", ...empty, claimed: rows.length };

  for (const post of rows) {
    const left = opts.deadline - Date.now();
    if (left < 15_000) {
      // Sin tiempo: se suelta para la próxima ejecución.
      await db.from("scheduled_posts").update({ claimed_at: null }).eq("id", post.id);
      r.pending++;
      continue;
    }
    const save = async (patch: Partial<ScheduledPostRow>) => {
      const { error: e } = await db.from("scheduled_posts").update(patch).eq("id", post.id);
      if (e) throw new Error(`No se pudo guardar el estado: ${e.message}`);
    };
    const res = await advancePost(post, { cfg, token, igUserId, prepareItems, save, budgetMs: Math.min(90_000, left - 12_000) });
    const label = `${KIND_LABEL[post.kind]} del ${new Date(post.scheduled_at ?? Date.now()).toLocaleString("es-CL", { timeZone: post.timezone, dateStyle: "short", timeStyle: "short" })}`;
    const args: Json = { post_id: post.id, tipo: post.kind, archivos: post.media.length, cuenta: status.igUsername, intento: post.attempts };
    if (res.outcome === "published") {
      r.published++;
      let socialId: string | null = null;
      if (post.create_social_post && res.mediaId && !post.social_post_id) {
        socialId = await createSocialPost(post, res.mediaId, res.permalink).catch((e: unknown) => {
          console.error("[calendario] contenido social", e instanceof Error ? e.message : e);
          return null;
        });
        if (socialId) await db.from("scheduled_posts").update({ social_post_id: socialId }).eq("id", post.id);
      }
      if (!res.recovered || res.mediaId) await audit(opts.actor ?? null, opts.source, `Publicó en Instagram: ${label}`, args, true, { media_id: res.mediaId, permalink: res.permalink, contenido_social: socialId });
    } else if (res.outcome === "pending") {
      r.pending++;
    } else {
      if (res.authError) await markNeedsReconnect(res.error);
      if (res.outcome === "failed") r.failed++;
      else r.retrying++;
      await audit(opts.actor ?? null, opts.source, `${res.outcome === "failed" ? "Falló" : "Reintentará"} publicar en Instagram: ${label}`, args, false, { error: res.error });
    }
  }
  if (r.published) revalidateTag(SOCIAL_TAG, { expire: 0 });
  r.message = rows.length ? `Publicados: ${r.published} · en proceso: ${r.pending} · reintentarán: ${r.retrying} · fallidos: ${r.failed}` : "Nada pendiente.";
  return r;
}

/** URL pública del sitio (para enlaces de producto con UTM). */
export const siteUrl = () => publicEnv.siteUrl;
