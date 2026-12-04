"use server";

import { z } from "zod";
import { revalidatePath, revalidateTag } from "next/cache";
import { assertAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SocialPostRow } from "@/lib/supabase/database.types";
import { rateAllow } from "@/features/assistant/server/guard";
import { SOCIAL_TAG } from "./queries";
import { adminSocialPosts, removePostFiles, searchProductsLite, storeWebp, suggestProductIds, syncSocialFromMeta, type AdminProductLite, type AdminSocialPost } from "./server";
import { cleanMetrics, parsePermalink, permalinkSchema, SOCIAL_BUCKET, SOCIAL_MAX_BYTES, SOCIAL_MAX_IMAGES, uploadType } from "./shared";

export type SocialResult<T = undefined> = { ok: true; message: string; data?: T } | { ok: false; message: string };

const PATH = "/admin/canales/social";
const FORBIDDEN = { ok: false as const, message: "No tienes permiso." };
const uuid = z.string().uuid();

async function admin() {
  try {
    return await assertAdmin();
  } catch {
    return null;
  }
}

function refresh() {
  revalidateTag(SOCIAL_TAG, { expire: 0 });
  revalidatePath(PATH);
}

const storage = () => createAdminClient().storage.from(SOCIAL_BUCKET);

/* ---------------- 1. subida manual: URLs firmadas (los archivos no pasan por la función) ---------------- */

const uploadReq = z
  .array(z.object({ name: z.string().min(1).max(200), size: z.number().int().min(1), type: z.string().max(80) }))
  .min(1)
  .max(SOCIAL_MAX_IMAGES);

export type PreparedUpload = { key: string; uploads: Array<{ name: string; path: string; url: string; kind: "video" | "image" }>; poster: { path: string; url: string } | null };

export async function prepareSocialUpload(files: Array<{ name: string; size: number; type: string }>): Promise<SocialResult<PreparedUpload>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  const parsed = uploadReq.safeParse(files);
  if (!parsed.success) return { ok: false, message: `Sube un video o entre 1 y ${SOCIAL_MAX_IMAGES} fotos.` };
  const kinds = parsed.data.map((f) => ({ f, t: uploadType(f.name, f.type) }));
  const bad = kinds.find((k) => !k.t);
  if (bad) return { ok: false, message: `${bad.f.name}: usa MP4, MOV, WEBM, JPG, PNG o WEBP.` };
  const videos = kinds.filter((k) => k.t!.kind === "video");
  if (videos.length > 1 || (videos.length === 1 && kinds.length > 1)) return { ok: false, message: "Sube un solo video, o solo fotos (carrusel)." };
  const big = kinds.find((k) => k.f.size > (k.t!.kind === "video" ? SOCIAL_MAX_BYTES : 20 * 1024 * 1024));
  if (big) return { ok: false, message: `${big.f.name} pesa demasiado (video máx. 80 MB, foto máx. 20 MB). Comprímelo e intenta de nuevo.` };
  if (!(await rateAllow(`social-subir:${me.id}`, 30, 10, 300))) return { ok: false, message: "Demasiadas subidas seguidas. Espera unos minutos." };
  const key = crypto.randomUUID();
  const uploads: PreparedUpload["uploads"] = [];
  for (const [i, { f, t }] of kinds.entries()) {
    const path = t!.kind === "video" ? `manual/${key}/video.${t!.ext}` : `manual/${key}/src-${i}.${t!.ext}`;
    const { data, error } = await storage().createSignedUploadUrl(path);
    if (error || !data) return { ok: false, message: "No se pudo preparar la subida. Intenta de nuevo." };
    uploads.push({ name: f.name, path, url: data.signedUrl, kind: t!.kind });
  }
  let poster: PreparedUpload["poster"] = null;
  if (videos.length) {
    const path = `manual/${key}/poster-src.png`;
    const { data } = await storage().createSignedUploadUrl(path);
    if (data) poster = { path, url: data.signedUrl };
  }
  return { ok: true, message: "Listo para subir.", data: { key, uploads, poster } };
}

/* ---------------- 2. crear publicación manual ---------------- */

const metricsInput = z.record(z.string(), z.union([z.number(), z.string()])).optional();

const createSchema = z.object({
  key: uuid,
  files: z.array(z.string().max(300)).min(1).max(SOCIAL_MAX_IMAGES),
  posterPath: z.string().max(300).nullable(),
  permalink: permalinkSchema,
  caption: z.string().trim().max(2200).default(""),
  posted_at: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default(""),
  metrics: metricsInput,
});

export async function createSocialPost(input: z.input<typeof createSchema>): Promise<SocialResult<{ id: string }>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const prefix = `manual/${d.key}/`;
  const own = (p: string) => p.startsWith(prefix) && !p.includes("..") && !p.slice(prefix.length).includes("/");
  if (!d.files.every(own) || (d.posterPath && !own(d.posterPath))) return { ok: false, message: "Archivos inválidos." };

  // Solo lo que de verdad se subió.
  const { data: listed } = await storage().list(`manual/${d.key}`, { limit: 50 });
  const present = new Set((listed ?? []).map((o) => `${prefix}${o.name}`));
  const files = d.files.filter((f) => present.has(f));
  if (!files.length) return { ok: false, message: "No llegó ningún archivo. Revisa tu conexión e intenta de nuevo." };

  const video = files.find((f) => /\/video\.(mp4|mov|webm)$/.test(f)) ?? null;
  // Fotos y portada → webp optimizado (el original se borra).
  const toRemove: string[] = [];
  const image_paths: string[] = [];
  for (const [i, f] of files.filter((x) => x !== video).entries()) {
    const { data: blob } = await storage().download(f);
    if (!blob) continue;
    const out = await storeWebp(`${prefix}img-${i}.webp`, Buffer.from(await blob.arrayBuffer()));
    if (out) image_paths.push(out);
    if (out !== f) toRemove.push(f);
  }
  let poster_path: string | null = null;
  if (d.posterPath && present.has(d.posterPath)) {
    const { data: blob } = await storage().download(d.posterPath);
    if (blob) poster_path = await storeWebp(`${prefix}poster.webp`, Buffer.from(await blob.arrayBuffer()), 720);
    toRemove.push(d.posterPath);
  }
  if (toRemove.length) await storage().remove(toRemove);
  if (!video && !image_paths.length) return { ok: false, message: "No se pudo procesar la foto. Prueba con otro archivo (JPG, PNG o WEBP)." };

  const link = d.permalink ? parsePermalink(d.permalink) : null;
  const db = createAdminClient();
  const { data: first } = await db.from("social_posts").select("position").order("position").limit(1);
  const { data: row, error } = await db
    .from("social_posts")
    .insert({
      source: link && link.ok ? link.source : "manual",
      media_type: video ? "video" : image_paths.length > 1 ? "carousel" : "image",
      permalink: link && link.ok ? link.url : null,
      caption: d.caption,
      posted_at: d.posted_at ? new Date(`${d.posted_at}T12:00:00-03:00`).toISOString() : null,
      video_path: video,
      poster_path: poster_path ?? (video ? null : image_paths[0] ?? null),
      image_paths,
      metrics: cleanMetrics(d.metrics ?? {}),
      metrics_updated_at: d.metrics && Object.keys(cleanMetrics(d.metrics)).length ? new Date().toISOString() : null,
      visible: false,
      // Lo nuevo va primero en el orden manual.
      position: (first?.[0]?.position ?? 10) - 10,
      updated_by: me.id,
    })
    .select("id")
    .single();
  if (error || !row) {
    await removePostFiles({ video_path: video, poster_path, image_paths });
    return { ok: false, message: "No se pudo guardar la publicación." };
  }
  // Sugerencias por el texto (sin IA: es instantáneo).
  if (d.caption) {
    const { ids } = await suggestProductIds(d.caption, false);
    if (ids.length) await db.from("social_posts").update({ suggested_product_ids: ids }).eq("id", row.id);
  }
  refresh();
  return { ok: true, message: "Publicación agregada (oculta). Vincula un producto y publícala.", data: { id: row.id } };
}

/* ---------------- 3. editar ---------------- */

const updateSchema = z.object({
  permalink: permalinkSchema.optional(),
  caption: z.string().trim().max(2200).optional(),
  badge_text: z.string().trim().max(80).optional(),
  featured: z.boolean().optional(),
  visible: z.boolean().optional(),
  posted_at: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional(),
  metrics: metricsInput,
});

export async function updateSocialPost(id: string, input: z.input<typeof updateSchema>): Promise<SocialResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Publicación inválida." };
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;
  const db = createAdminClient();
  const { data: cur } = await db.from("social_posts").select("id, video_path, poster_path, image_paths, source").eq("id", id).maybeSingle();
  if (!cur) return { ok: false, message: "La publicación ya no existe." };
  if (d.visible) {
    const { count } = await db.from("social_post_products").select("product_id", { count: "exact", head: true }).eq("post_id", id);
    if (!count) return { ok: false, message: "Vincula al menos un producto antes de mostrarla en la tienda." };
    if (!cur.video_path && !cur.poster_path && !(cur.image_paths as string[]).length) return { ok: false, message: "Esta publicación aún no tiene video ni foto. Sincroniza de nuevo o súbela a mano." };
  }
  const patch: Partial<SocialPostRow> = { updated_by: me.id };
  if (d.permalink !== undefined) {
    const link = d.permalink ? parsePermalink(d.permalink) : null;
    patch.permalink = link && link.ok ? link.url : null;
    if (cur.source === "manual" && link && link.ok) patch.source = link.source;
  }
  if (d.caption !== undefined) patch.caption = d.caption;
  if (d.badge_text !== undefined) patch.badge_text = d.badge_text;
  if (d.featured !== undefined) patch.featured = d.featured;
  if (d.visible !== undefined) patch.visible = d.visible;
  if (d.posted_at !== undefined) patch.posted_at = d.posted_at ? new Date(`${d.posted_at}T12:00:00-03:00`).toISOString() : null;
  if (d.metrics !== undefined) {
    patch.metrics = cleanMetrics(d.metrics);
    patch.metrics_updated_at = new Date().toISOString();
  }
  const { error } = await db.from("social_posts").update(patch).eq("id", id);
  if (error) return { ok: false, message: "No se pudo guardar." };
  refresh();
  return { ok: true, message: d.visible === true ? "Publicada en la tienda." : d.visible === false ? "Oculta de la tienda." : "Cambios guardados." };
}

const linksSchema = z.array(z.object({ productId: uuid, primary: z.boolean() })).max(8);

/** Reemplaza los productos de la publicación. El primero marcado (o el primero) es el principal. */
export async function setSocialPostProducts(id: string, links: Array<{ productId: string; primary: boolean }>): Promise<SocialResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Publicación inválida." };
  const parsed = linksSchema.safeParse(links);
  if (!parsed.success) return { ok: false, message: "Máximo 8 productos." };
  const uniq = parsed.data.filter((l, i, a) => a.findIndex((x) => x.productId === l.productId) === i);
  const primaryIdx = Math.max(0, uniq.findIndex((l) => l.primary));
  const db = createAdminClient();
  const { error: delErr } = await db.from("social_post_products").delete().eq("post_id", id);
  if (delErr) return { ok: false, message: "No se pudo guardar." };
  if (uniq.length) {
    const { error } = await db.from("social_post_products").insert(uniq.map((l, i) => ({ post_id: id, product_id: l.productId, position: i, is_primary: i === primaryIdx })));
    if (error) return { ok: false, message: "No se pudo guardar (¿producto eliminado?)." };
  } else {
    // Sin productos no puede estar en la tienda.
    await db.from("social_posts").update({ visible: false, updated_by: me.id }).eq("id", id);
  }
  refresh();
  return { ok: true, message: uniq.length ? "Productos actualizados." : "Sin productos: quedó oculta." };
}

export async function deleteSocialPost(id: string): Promise<SocialResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Publicación inválida." };
  const db = createAdminClient();
  const { data: row } = await db.from("social_posts").select("video_path, poster_path, image_paths").eq("id", id).maybeSingle();
  if (!row) return { ok: false, message: "La publicación ya no existe." };
  const { error } = await db.from("social_posts").delete().eq("id", id);
  if (error) return { ok: false, message: "No se pudo eliminar." };
  await removePostFiles(row).catch((e: unknown) => console.error("[social] borrar archivos", e instanceof Error ? e.message : e));
  refresh();
  return { ok: true, message: "Publicación eliminada." };
}

export async function reorderSocialPosts(ids: string[]): Promise<SocialResult> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  const parsed = z.array(uuid).min(1).max(300).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return { ok: false, message: "Orden inválido." };
  const db = createAdminClient();
  const results = await Promise.all(parsed.data.map((pid, i) => db.from("social_posts").update({ position: (i + 1) * 10 }).eq("id", pid)));
  if (results.some((r) => r.error)) return { ok: false, message: "No se pudo guardar el orden." };
  refresh();
  return { ok: true, message: "Orden guardado." };
}

/* ---------------- 4. Meta, sugerencias y búsqueda ---------------- */

export async function syncSocialNow(): Promise<SocialResult<{ created: number; updated: number; errors: string[] }>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!(await rateAllow(`social-sync:${me.id}`, 4, 10, 40))) return { ok: false, message: "Ya sincronizaste hace poco. Espera unos minutos." };
  const r = await syncSocialFromMeta({ deadline: Date.now() + 240_000 });
  if (r.created || r.updated) refresh();
  return r.ok ? { ok: true, message: r.message, data: { created: r.created, updated: r.updated, errors: r.errors } } : { ok: false, message: r.message };
}

export async function suggestForPost(id: string, useAi: boolean): Promise<SocialResult<AdminProductLite[]>> {
  const me = await admin();
  if (!me) return FORBIDDEN;
  if (!uuid.safeParse(id).success) return { ok: false, message: "Publicación inválida." };
  if (useAi && !(await rateAllow(`social-ia:${me.id}`, 20, 10, 200))) return { ok: false, message: "Demasiadas consultas a la IA. Espera unos minutos." };
  const db = createAdminClient();
  const { data: row } = await db.from("social_posts").select("caption").eq("id", id).maybeSingle();
  if (!row) return { ok: false, message: "La publicación ya no existe." };
  if (!row.caption.trim()) return { ok: false, message: "La publicación no tiene texto para comparar. Busca el producto a mano." };
  const { ids, ai } = await suggestProductIds(row.caption, useAi);
  await db.from("social_posts").update({ suggested_product_ids: ids }).eq("id", id);
  const { data: prods } = ids.length ? await db.from("products").select("id, name, sku, slug, image_url, active").in("id", ids) : { data: [] as AdminProductLite[] };
  const ordered = ids.map((pid) => (prods ?? []).find((p) => p.id === pid)).filter((p): p is AdminProductLite => Boolean(p));
  revalidatePath(PATH);
  return { ok: true, message: ordered.length ? `${ordered.length} sugerencias${ai ? " (con IA)" : ""}.` : "Sin coincidencias claras. Busca el producto a mano.", data: ordered };
}

export async function searchSocialProducts(q: string): Promise<AdminProductLite[]> {
  const me = await admin();
  if (!me) return [];
  return searchProductsLite(String(q ?? ""));
}

export async function reloadSocialPosts(): Promise<AdminSocialPost[]> {
  const me = await admin();
  if (!me) return [];
  return adminSocialPosts();
}
