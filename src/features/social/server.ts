import "server-only";
import sharp from "sharp";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { streamChat, deepseekConfigured } from "@/lib/ai/deepseek";
import { MetaError } from "@/lib/meta/graph";
import { adVideoSource, igMediaInsights, igRecentMedia, recentAds, type FetchedAd, type FetchedPost } from "@/lib/meta/social";
import type { SocialMetrics, SocialPostRow } from "@/lib/supabase/database.types";
import { getMetaConnection, getMetaToken, markNeedsReconnect, metaErrorMessage, metaSetup } from "@/features/meta/server";
import { cleanMetrics, matchProducts, socialUrl, SOCIAL_BUCKET, SOCIAL_MAX_BYTES, type MatchProduct } from "./shared";

/* Servidor del contenido social: archivos en el bucket, sincronización con Meta, lecturas del panel
   y ranking con IA. Todo con service role: el llamador ya verificó admin (o es el cron con CRON_SECRET). */

const storage = () => createAdminClient().storage.from(SOCIAL_BUCKET);

/* ------------------------------ archivos ------------------------------ */

/** Descarga con tope de tamaño y tiempo. null si es más grande que `max`, falla o tarda demasiado. */
export async function downloadCapped(url: string, max: number, timeoutMs = 45_000): Promise<{ buf: Buffer; type: string } | null> {
  if (!/^https:\/\//.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (!res.ok || !res.body) return null;
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > max) return null;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return { buf: Buffer.concat(chunks), type: res.headers.get("content-type") ?? "" };
  } catch {
    return null;
  }
}

/** Foto → webp (máx. `width` px de ancho) en el bucket. Devuelve la ruta o null. */
export async function storeWebp(path: string, input: Buffer, width = 1080): Promise<string | null> {
  try {
    const out = await sharp(input, { failOn: "none" }).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    const { error } = await storage().upload(path, out, { contentType: "image/webp", upsert: true, cacheControl: "31536000" });
    if (error) throw new Error(error.message);
    return path;
  } catch (e) {
    console.error("[social] guardar foto", path, e instanceof Error ? e.message : e);
    return null;
  }
}

async function storeVideo(path: string, buf: Buffer): Promise<string | null> {
  const { error } = await storage().upload(path, buf, { contentType: "video/mp4", upsert: true, cacheControl: "31536000" });
  if (error) {
    console.error("[social] guardar video", path, error.message);
    return null;
  }
  return path;
}

/** Borra todos los archivos de una publicación (sus rutas guardadas y la carpeta). */
export async function removePostFiles(row: Pick<SocialPostRow, "video_path" | "poster_path" | "image_paths">): Promise<void> {
  const paths = [row.video_path, row.poster_path, ...row.image_paths].filter((p): p is string => Boolean(p));
  const folders = [...new Set(paths.map((p) => p.split("/").slice(0, -1).join("/")).filter(Boolean))];
  const all = new Set(paths);
  for (const f of folders) {
    const { data } = await storage().list(f, { limit: 100 });
    for (const o of data ?? []) all.add(`${f}/${o.name}`);
  }
  if (all.size) await storage().remove([...all]);
}

/** Copia al bucket el video/portada/fotos de una publicación de Meta (las URLs de Meta vencen). */
async function copyMedia(item: FetchedPost, videoUrl: string | null): Promise<{ video_path: string | null; poster_path: string | null; image_paths: string[]; note: string | null }> {
  const folder = `meta/${item.externalId.replace(/[^\w-]/g, "_")}`;
  let note: string | null = null;
  let video_path: string | null = null;
  if (videoUrl) {
    const v = await downloadCapped(videoUrl, SOCIAL_MAX_BYTES, 90_000);
    if (v) video_path = await storeVideo(`${folder}/video.mp4`, v.buf);
    else note = "El video pesa más de 80 MB o no se pudo descargar: se muestra solo la portada.";
  }
  let poster_path: string | null = null;
  if (item.thumbUrl) {
    const t = await downloadCapped(item.thumbUrl, 15 * 1024 * 1024, 30_000);
    if (t) poster_path = await storeWebp(`${folder}/poster.webp`, t.buf, 720);
  }
  const image_paths: string[] = [];
  for (const [i, u] of item.imageUrls.entries()) {
    const im = await downloadCapped(u, 15 * 1024 * 1024, 30_000);
    const p = im ? await storeWebp(`${folder}/img-${i}.webp`, im.buf) : null;
    if (p) image_paths.push(p);
  }
  return { video_path, poster_path, image_paths, note };
}

/* --------------------------- sincronización --------------------------- */

export type SyncReport = { ok: boolean; message: string; created: number; updated: number; errors: string[] };

export type MetaSocialStatus = { connected: boolean; reason: string | null; igUsername: string | null; adAccount: string | null };

/** ¿Se puede sincronizar? (para habilitar el botón y explicar por qué no). Nunca lanza. */
export async function metaSocialStatus(): Promise<MetaSocialStatus> {
  const setup = metaSetup();
  if (!setup.cfg) return { connected: false, reason: "La app de Meta no está configurada en el servidor.", igUsername: null, adAccount: null };
  const { conn } = await getMetaConnection().catch(() => ({ conn: null }));
  if (!conn?.hasToken || !conn.fb_user_id) return { connected: false, reason: "Meta aún no está conectado. Conéctalo en Canales de ventas → Facebook & Instagram con la cuenta que administra el Instagram y los anuncios de Allister.", igUsername: null, adAccount: null };
  if (conn.needs_reconnect) return { connected: false, reason: "La conexión con Meta expiró. Vuelve a conectar en Canales de ventas → Facebook & Instagram.", igUsername: conn.ig_username, adAccount: conn.ad_account_name };
  if (!conn.ig_user_id && !conn.ad_account_id) return { connected: false, reason: "Elige la cuenta de Instagram o la cuenta publicitaria en Canales de ventas → Facebook & Instagram.", igUsername: null, adAccount: null };
  return { connected: true, reason: null, igUsername: conn.ig_username, adAccount: conn.ad_account_name };
}

async function catalogForMatching(): Promise<MatchProduct[]> {
  const { data } = await createAdminClient().from("products").select("id, name, sku, model_code, color_label").eq("active", true).limit(2000);
  return data ?? [];
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

/**
 * Trae publicaciones de Instagram y anuncios de Meta, actualiza métricas y crea las nuevas OCULTAS
 * (con productos sugeridos). Nunca publica en la tienda. `deadline` corta las descargas a tiempo
 * (lo que no alcance se completa en la siguiente sincronización).
 */
export async function syncSocialFromMeta(opts: { deadline?: number; limit?: number } = {}): Promise<SyncReport> {
  const deadline = opts.deadline ?? Date.now() + 50_000;
  const limit = opts.limit ?? 25;
  const status = await metaSocialStatus();
  if (!status.connected) return { ok: false, message: status.reason ?? "Meta no está conectado.", created: 0, updated: 0, errors: [] };
  const cfg = metaSetup().cfg!;
  const token = await getMetaToken();
  const { conn } = await getMetaConnection();
  if (!token || !conn) return { ok: false, message: "No hay token de Meta guardado. Vuelve a conectar.", created: 0, updated: 0, errors: [] };

  const errors: string[] = [];
  const [ig, ads] = await Promise.allSettled([
    conn.ig_user_id ? igRecentMedia(cfg, token, conn.ig_user_id, limit) : Promise.resolve([] as FetchedPost[]),
    conn.ad_account_id ? recentAds(cfg, token, conn.ad_account_id, limit) : Promise.resolve([] as FetchedAd[]),
  ]);
  for (const r of [ig, ads]) {
    if (r.status === "rejected") {
      if (r.reason instanceof MetaError && r.reason.code === "auth") await markNeedsReconnect(r.reason.message);
      errors.push(metaErrorMessage(r.reason));
    }
  }
  const igItems = ig.status === "fulfilled" ? ig.value : [];
  const adItems = ads.status === "fulfilled" ? ads.value : [];
  if (!igItems.length && !adItems.length) {
    return { ok: errors.length === 0, message: errors[0] ?? "No hay publicaciones ni anuncios nuevos.", created: 0, updated: 0, errors };
  }

  // Métricas de Instagram (en paralelo acotado).
  await pool(igItems, 4, async (it) => {
    if (Date.now() > deadline) return;
    try {
      const ins = await igMediaInsights(cfg, token, it.externalId.replace(/^ig_/, ""), it.mediaType === "video");
      it.metrics = { ...it.metrics, ...ins };
    } catch (e) {
      errors.push(metaErrorMessage(e));
    }
  });

  const all: Array<FetchedPost | FetchedAd> = [...igItems, ...adItems];
  const db = createAdminClient();
  const { data: existing } = await db.from("social_posts").select("id, external_id, video_path, poster_path, image_paths").in("external_id", all.map((a) => a.externalId));
  const byExt = new Map((existing ?? []).map((r) => [r.external_id as string, r]));
  const catalog = await catalogForMatching();
  const now = new Date().toISOString();
  const { data: last } = await db.from("social_posts").select("position").order("position", { ascending: false }).limit(1);
  let position = (last?.[0]?.position ?? 0) + 10;
  let created = 0;
  let updated = 0;

  for (const it of all) {
    const metrics = cleanMetrics(it.metrics);
    const row = byExt.get(it.externalId);
    const needsMedia = !row || (!row.video_path && !row.poster_path && !(row.image_paths as string[]).length);
    let media: Awaited<ReturnType<typeof copyMedia>> | null = null;
    if (needsMedia && Date.now() < deadline) {
      let videoUrl = it.videoUrl;
      if ("videoId" in it && it.videoId && !videoUrl) {
        const src = await adVideoSource(cfg, token, it.videoId).catch(() => ({ source: null, picture: null }));
        videoUrl = src.source;
        if (!it.thumbUrl && src.picture) it.thumbUrl = src.picture;
      }
      media = await copyMedia(it, videoUrl);
    }
    if (row) {
      const patch: Partial<SocialPostRow> = { metrics, metrics_updated_at: now };
      if (media) Object.assign(patch, { video_path: media.video_path, poster_path: media.poster_path, image_paths: media.image_paths, sync_note: media.note });
      const { error } = await db.from("social_posts").update(patch).eq("id", row.id);
      if (error) errors.push(error.message);
      else updated++;
      continue;
    }
    const suggested = matchProducts(it.caption, catalog).map((h) => h.id);
    const { error } = await db.from("social_posts").insert({
      source: it.source,
      external_id: it.externalId,
      media_type: media?.video_path ? "video" : it.mediaType === "video" ? (media?.poster_path ? "image" : "video") : it.mediaType,
      permalink: it.permalink && /^https:\/\//.test(it.permalink) ? it.permalink.slice(0, 500) : null,
      caption: it.caption.slice(0, 2200),
      posted_at: it.postedAt,
      video_path: media?.video_path ?? null,
      poster_path: media?.poster_path ?? null,
      image_paths: media?.image_paths ?? [],
      metrics,
      metrics_updated_at: now,
      visible: false,
      position,
      suggested_product_ids: suggested,
      sync_note: media ? media.note : "Pendiente: la media se descarga en la próxima sincronización.",
    });
    if (error) errors.push(error.message);
    else {
      created++;
      position += 10;
    }
  }
  const message = `${created} nuevas · ${updated} actualizadas${errors.length ? ` · ${errors.length} avisos` : ""}.`;
  return { ok: true, message, created, updated, errors: [...new Set(errors)].slice(0, 5) };
}

/* ------------------------------- panel ------------------------------- */

export type AdminProductLite = { id: string; name: string; sku: string; slug: string; image_url: string | null; active: boolean };
export type AdminSocialPost = Omit<SocialPostRow, "metrics"> & {
  metrics: SocialMetrics;
  videoUrl: string | null;
  posterUrl: string | null;
  imageUrls: string[];
  products: Array<AdminProductLite & { is_primary: boolean }>;
  suggestions: AdminProductLite[];
};

const LITE = "id, name, sku, slug, image_url, active" as const;

export async function adminSocialPosts(): Promise<AdminSocialPost[]> {
  const db = createAdminClient();
  const { data: posts, error } = await db.from("social_posts").select("*").order("position").order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error(error.message);
  if (!posts?.length) return [];
  const { data: links } = await db.from("social_post_products").select("post_id, product_id, position, is_primary").in("post_id", posts.map((p) => p.id));
  const ids = [...new Set([...(links ?? []).map((l) => l.product_id), ...posts.flatMap((p) => p.suggested_product_ids ?? [])])];
  const { data: prods } = ids.length ? await db.from("products").select(LITE).in("id", ids) : { data: [] as AdminProductLite[] };
  const byId = new Map((prods ?? []).map((p) => [p.id, p]));
  const base = publicEnv.supabaseUrl;
  return posts.map((p) => {
    const mine = (links ?? []).filter((l) => l.post_id === p.id).sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.position - b.position);
    const linked = new Set(mine.map((l) => l.product_id));
    return {
      ...p,
      metrics: cleanMetrics(p.metrics),
      videoUrl: socialUrl(base, p.video_path),
      posterUrl: socialUrl(base, p.poster_path),
      imageUrls: (p.image_paths ?? []).map((x) => socialUrl(base, x)).filter((u): u is string => Boolean(u)),
      products: mine.map((l) => byId.get(l.product_id)).filter((x): x is AdminProductLite => Boolean(x)).map((x) => ({ ...x, is_primary: mine.find((l) => l.product_id === x.id)?.is_primary ?? false })),
      suggestions: (p.suggested_product_ids ?? []).filter((id) => !linked.has(id)).map((id) => byId.get(id)).filter((x): x is AdminProductLite => Boolean(x)),
    };
  });
}

/** Busca productos (nombre, SKU o código de modelo) para el selector del panel. */
export async function searchProductsLite(q: string): Promise<AdminProductLite[]> {
  const term = q.trim().replace(/[%_,()]/g, " ").slice(0, 60);
  let query = createAdminClient().from("products").select(LITE).order("active", { ascending: false }).order("name").limit(12);
  if (term) query = query.or(`name.ilike.%${term}%,sku.ilike.%${term}%,model_code.ilike.%${term}%`);
  const { data } = await query;
  return data ?? [];
}

/**
 * Sugerencias para un texto: coincidencia difusa con el catálogo y, si hay DeepSeek, re-ranking de los
 * candidatos por IA (máx. 3). Solo sugiere: el admin confirma.
 */
export async function suggestProductIds(text: string, useAi: boolean): Promise<{ ids: string[]; ai: boolean }> {
  const catalog = await catalogForMatching();
  const fuzzy = matchProducts(text, catalog, 10, 1.5);
  if (!useAi || !deepseekConfigured() || !text.trim()) return { ids: fuzzy.slice(0, 3).map((h) => h.id), ai: false };
  // Con pocos candidatos difusos se le pasa también una muestra del catálogo por nombre.
  const pool = fuzzy.length >= 3 ? fuzzy.map((h) => catalog.find((c) => c.id === h.id)!).filter(Boolean) : catalog.slice(0, 120);
  const list = pool.map((p, i) => `${i + 1}. ${p.name} | SKU ${p.sku}${p.model_code ? ` | modelo ${p.model_code}` : ""}${p.color_label ? ` | color ${p.color_label}` : ""}`).join("\n");
  try {
    let content = "";
    for await (const ev of streamChat({
      messages: [
        { role: "system", content: 'Eres un asistente de una tienda de anteojos. Dado el texto de un post o anuncio de Instagram y una lista numerada de productos, responde SOLO JSON {"ids":[n,...]} con hasta 3 números de los productos que más probablemente aparecen, del más al menos probable. Si ninguno calza, {"ids":[]}.' },
        { role: "user", content: `Texto del post:\n"""\n${text.slice(0, 1500)}\n"""\n\nProductos:\n${list}` },
      ],
      temperature: 0,
      maxTokens: 200,
      signal: AbortSignal.timeout(25_000),
    })) {
      if (ev.type === "done") content = ev.content;
    }
    const m = /\{[\s\S]*\}/.exec(content);
    const parsed = m ? (JSON.parse(m[0]) as { ids?: unknown }) : null;
    const nums = Array.isArray(parsed?.ids) ? parsed.ids.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= pool.length) : [];
    const ids = [...new Set(nums.map((n) => pool[n - 1].id))].slice(0, 3);
    return { ids: ids.length ? ids : fuzzy.slice(0, 3).map((h) => h.id), ai: ids.length > 0 };
  } catch (e) {
    console.error("[social] IA sugerencias", e instanceof Error ? e.message : e);
    return { ids: fuzzy.slice(0, 3).map((h) => h.id), ai: false };
  }
}
