"use server";

import crypto from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { revalidatePath, revalidateTag } from "next/cache";
import { assertAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { publicEnv } from "@/lib/env";
import type { Json } from "@/lib/supabase/database.types";
import { isAuthError, MetaError, revokeMetaToken, PUBLISH_SCOPES, TAG_SCOPES } from "@/lib/meta/graph";
import { findTaggableProduct, IG_CAPTION_MAX, IG_CAROUSEL_MAX, publishToInstagram, type IgTaggableProduct, type MetaPixel } from "@/lib/meta/api";
import { parseTracking } from "@/features/channels/schemas";
import { saveTrackingSettings } from "@/features/channels/actions";
import { cachedAssets, cachedIgShopping, cachedPixels, getMetaConnection, getMetaToken, markNeedsReconnect, META_TAG, metaErrorMessage, metaSetup, requireMetaConfig } from "./server";

export type MetaActionResult = { ok: boolean; message: string; permalink?: string | null };

const PATH = "/admin/canales/meta";

async function admin() {
  try {
    return await assertAdmin();
  } catch {
    return null;
  }
}

/** Quita la autorización en Meta (DELETE /me/permissions) y borra el token y los activos. */
export async function disconnectMeta(): Promise<MetaActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const token = await getMetaToken();
  const { cfg } = metaSetup();
  if (token && cfg) await revokeMetaToken(cfg, token);
  const { error } = await createAdminClient()
    .from("meta_connection")
    .update({
      fb_user_id: null,
      fb_user_name: null,
      access_token_enc: null,
      token_expires_at: null,
      granted_scopes: [],
      connected_at: null,
      connected_by: null,
      needs_reconnect: false,
      last_error: null,
      business_id: null,
      business_name: null,
      ad_account_id: null,
      ad_account_name: null,
      ad_account_currency: null,
      page_id: null,
      page_name: null,
      ig_user_id: null,
      ig_username: null,
      pixel_id: null,
      pixel_name: null,
    })
    .eq("id", true);
  if (error) return { ok: false, message: "No se pudo desconectar. Intenta de nuevo." };
  revalidateTag(META_TAG, { expire: 0 });
  revalidatePath(PATH);
  revalidatePath("/admin/canales");
  console.log(`[meta] desconectado por ${me.email}`);
  return { ok: true, message: "Meta desconectado." };
}

const numericId = z.string().trim().regex(/^\d{1,30}$/);

/** Pixeles (conjuntos de datos) de una cuenta publicitaria, para el selector. */
export async function loadMetaPixels(adAccountId: string): Promise<{ ok: true; pixels: MetaPixel[] } | { ok: false; message: string }> {
  if (!(await admin())) return { ok: false, message: "No tienes permiso." };
  const id = numericId.safeParse(adAccountId);
  if (!id.success) return { ok: false, message: "Cuenta inválida." };
  try {
    return { ok: true, pixels: await cachedPixels(id.data) };
  } catch (e) {
    return { ok: false, message: metaErrorMessage(e) };
  }
}

const assetsSchema = z.object({
  business_id: z.union([z.literal(""), numericId]).default(""),
  ad_account_id: z.union([z.literal(""), numericId]).default(""),
  page_id: z.union([z.literal(""), numericId]).default(""),
  pixel_id: z.union([z.literal(""), z.string().trim().regex(/^\d{10,20}$/)]).default(""),
});

/**
 * Guarda qué activos son de Allister. Los nombres se toman de Meta (no del formulario) y se verifica que el
 * usuario conectado tenga acceso a cada id. Elegir el pixel lo activa en el sitio (site_settings.tracking).
 */
export async function saveMetaAssets(input: unknown): Promise<MetaActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const parsed = assetsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Selección inválida." };
  const v = parsed.data;
  try {
    const assets = await cachedAssets();
    const business = v.business_id ? assets.businesses.find((b) => b.id === v.business_id) : null;
    const account = v.ad_account_id ? assets.adAccounts.find((a) => a.id === v.ad_account_id) : null;
    const page = v.page_id ? assets.pages.find((p) => p.id === v.page_id) : null;
    if ((v.business_id && !business) || (v.ad_account_id && !account) || (v.page_id && !page)) return { ok: false, message: "Algún activo ya no está disponible para la cuenta conectada. Recarga la página." };
    const pixel = v.pixel_id && account ? (await cachedPixels(account.id)).find((p) => p.id === v.pixel_id) : null;
    if (v.pixel_id && !pixel) return { ok: false, message: "El pixel no pertenece a la cuenta publicitaria elegida." };

    const { error } = await createAdminClient()
      .from("meta_connection")
      .update({
        business_id: business?.id ?? null,
        business_name: business?.name.slice(0, 200) ?? null,
        ad_account_id: account?.id ?? null,
        ad_account_name: account?.name.slice(0, 200) ?? null,
        ad_account_currency: account?.currency.slice(0, 8) ?? null,
        page_id: page?.id ?? null,
        page_name: page?.name.slice(0, 200) ?? null,
        ig_user_id: page?.ig?.id ?? null,
        ig_username: page?.ig?.username.slice(0, 100) ?? null,
        pixel_id: pixel?.id ?? null,
        pixel_name: pixel?.name.slice(0, 200) ?? null,
      })
      .eq("id", true);
    if (error) {
      console.error("[meta] activos", error.message);
      return { ok: false, message: "No se pudo guardar. Intenta de nuevo." };
    }

    let pixelNote = "";
    if (pixel) {
      // Reutiliza la acción de Canales: valida, guarda e invalida la caché del sitio.
      const supabase = await createClient();
      const { data } = await supabase.from("site_settings").select("tracking").eq("id", 1).maybeSingle();
      const current = parseTracking(data?.tracking);
      if (current.meta_pixel_id !== pixel.id) {
        const r = await saveTrackingSettings({ ...current, meta_pixel_id: pixel.id });
        pixelNote = r.ok ? ` El pixel ${pixel.id} ya está activo en el sitio.` : " No se pudo activar el pixel en el sitio; pégalo en Seguimiento.";
      }
    }
    revalidateTag(META_TAG, { expire: 0 });
    revalidatePath(PATH);
    revalidatePath("/admin/canales");
    return { ok: true, message: `Activos guardados.${pixelNote}` };
  } catch (e) {
    return { ok: false, message: metaErrorMessage(e) };
  }
}

/* ---------------------------------------------------------------- publicar en Instagram */

const publishSchema = z.object({
  productId: z.uuid(),
  images: z.array(z.string().trim().min(1).max(1000)).min(1).max(IG_CAROUSEL_MAX),
  caption: z.string().trim().min(1, "Escribe el texto del post.").max(IG_CAPTION_MAX),
  tag: z.boolean().default(false),
});

export type TagCheck = { ok: boolean; ready: boolean; message: string };

type Conn = NonNullable<Awaited<ReturnType<typeof getMetaConnection>>["conn"]>;

/** Busca el producto de la tienda en el catálogo de Instagram (retailer_id = SKU o UUID, igual que el feed). */
async function resolveTag(conn: Conn, product: { id: string; sku: string | null }): Promise<{ product: IgTaggableProduct | null; message: string | null }> {
  if (!conn.ig_user_id) return { product: null, message: "Elige la cuenta de Instagram de Allister en la vista de Meta." };
  if (!TAG_SCOPES.every((sc) => conn.granted_scopes.includes(sc))) return { product: null, message: "Falta el permiso para etiquetar productos. Reconecta Meta y acepta “Etiquetar productos” y “Administrar catálogos”." };
  const shopping = await cachedIgShopping(conn.ig_user_id);
  if (!shopping.eligible) return { product: null, message: "Tu Instagram aún no puede etiquetar productos: necesita una tienda de Instagram aprobada (Commerce Manager)." };
  const catalog = shopping.catalogs[0];
  if (!catalog) return { product: null, message: "El Instagram no tiene un catálogo disponible. Conecta el catálogo en Commerce Manager." };
  const cfg = requireMetaConfig();
  const token = await getMetaToken();
  if (!token) return { product: null, message: "Conecta Meta primero." };
  const hit = await findTaggableProduct(cfg, token, conn.ig_user_id, catalog.id, product.sku || product.id);
  if (!hit) return { product: null, message: `Este producto no está en el catálogo “${catalog.name}”. Revisa que el feed de Meta esté conectado en Commerce Manager.` };
  if (hit.reviewStatus && hit.reviewStatus !== "approved") return { product: hit, message: `Meta aún no aprueba este producto para etiquetas (estado: ${hit.reviewStatus}). La etiqueta no se vería.` };
  return { product: hit, message: null };
}

/** ¿Se puede etiquetar este producto en el post? (lo muestra el formulario al elegir el producto) */
export async function checkInstagramProductTag(productId: unknown): Promise<TagCheck> {
  if (!(await admin())) return { ok: false, ready: false, message: "No tienes permiso." };
  const id = z.uuid().safeParse(productId);
  if (!id.success) return { ok: false, ready: false, message: "Producto inválido." };
  const { conn } = await getMetaConnection();
  if (!conn?.hasToken || conn.needs_reconnect) return { ok: false, ready: false, message: "Conecta Meta primero." };
  const { data: product } = await createAdminClient().from("products").select("id, sku").eq("id", id.data).maybeSingle();
  if (!product) return { ok: false, ready: false, message: "Producto no encontrado." };
  try {
    const r = await resolveTag(conn, product);
    return r.message ? { ok: true, ready: false, message: r.message } : { ok: true, ready: true, message: "Se etiquetará el producto: al tocar la foto, se ve el precio y el enlace a la tienda." };
  } catch (e) {
    if (isAuthError(e)) await markNeedsReconnect(e instanceof Error ? e.message : "Token inválido");
    return { ok: false, ready: false, message: metaErrorMessage(e) };
  }
}

const absolute = (u: string) => (u.startsWith("/") ? `${publicEnv.siteUrl}${u}` : u);

/**
 * Instagram solo acepta JPEG por URL pública. Las fotos de producto son WebP: se convierten (máx. 1440 px,
 * relación entre 4:5 y 1.91:1 con relleno blanco) y se suben al bucket público "productos" en instagram/.
 */
async function toPublicJpeg(src: string): Promise<string> {
  const res = await fetch(absolute(src), { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (!res.ok) throw new Error(`No se pudo leer la imagen (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 26_214_400) throw new Error("Imagen demasiado grande.");
  const img = sharp(buf, { limitInputPixels: 50_000_000 }).rotate();
  const meta = await img.metadata();
  const w = meta.width ?? 1080;
  const h = meta.height ?? 1080;
  const ratio = w / h;
  let pipeline = img.resize({ width: 1440, height: 1440, fit: "inside", withoutEnlargement: true });
  if (ratio < 0.8 || ratio > 1.91) {
    const target = ratio < 0.8 ? { width: 1080, height: 1350 } : { width: 1440, height: 754 };
    pipeline = sharp(buf).rotate().resize({ ...target, fit: "contain", background: "#ffffff" });
  }
  const jpeg = await pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  const name = `instagram/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.jpg`;
  const storage = createAdminClient().storage.from("productos");
  const { error } = await storage.upload(name, jpeg, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
  if (error) throw new Error(`No se pudo preparar la imagen: ${error.message}`);
  return storage.getPublicUrl(name).data.publicUrl;
}

async function audit(me: { id: string; email: string }, summary: string, args: Json, ok: boolean, result: Json) {
  const { error } = await createAdminClient().from("admin_audit_log").insert({ user_id: me.id, user_email: me.email, source: "panel", tool: "publicar_instagram", summary: summary.slice(0, 300), args, ok, result });
  if (error) console.error("[meta] auditoría", error.message);
}

/** Publica un producto en el Instagram conectado. La confirmación se pide en el cliente antes de llamar. */
export async function publishProductToInstagram(input: unknown): Promise<MetaActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const { productId, images, caption, tag } = parsed.data;

  const { conn } = await getMetaConnection();
  if (!conn?.hasToken) return { ok: false, message: "Conecta Meta primero." };
  if (conn.needs_reconnect) return { ok: false, message: "La conexión con Meta expiró. Vuelve a conectar." };
  if (!conn.ig_user_id) return { ok: false, message: "Elige la cuenta de Instagram de Allister en la vista de Meta." };
  if (!conn.granted_scopes.some((s) => (PUBLISH_SCOPES as readonly string[]).includes(s))) return { ok: false, message: "Falta el permiso para publicar en Instagram. Reconecta y acepta “Publicar contenido”." };

  const db = createAdminClient();
  const { data: allowed } = await db.rpc("rate_allow", { p_key: `ig_publish:${me.id}`, p_max: 5, p_window_min: 60, p_max_day: 20 });
  if (allowed !== true) return { ok: false, message: "Demasiadas publicaciones seguidas. Espera un rato." };

  const { data: product } = await db.from("products").select("id, name, sku, image_url, gallery_images").eq("id", productId).maybeSingle();
  if (!product) return { ok: false, message: "Producto no encontrado." };
  const gallery = new Set([product.image_url, ...(product.gallery_images ?? [])].filter((x): x is string => Boolean(x)));
  if (images.some((u) => !gallery.has(u))) return { ok: false, message: "Solo se pueden publicar fotos de la galería del producto." };

  const args: Json = { producto: product.name, product_id: product.id, imagenes: images.length, cuenta: conn.ig_username ?? conn.ig_user_id, etiqueta: tag };
  try {
    const cfg = requireMetaConfig();
    const token = await getMetaToken();
    if (!token) return { ok: false, message: "Conecta Meta primero." };
    // Si pidió etiquetar y no se puede, no publica: mejor avisar que publicar sin la etiqueta esperada.
    let productIds: string[] = [];
    if (tag) {
      const t = await resolveTag(conn, product);
      if (t.message || !t.product) return { ok: false, message: `${t.message ?? "No se pudo etiquetar."} Desmarca “Etiquetar producto” para publicar sin etiqueta.` };
      productIds = [t.product.productId];
    }
    const urls: string[] = [];
    for (const u of images) urls.push(await toPublicJpeg(u));
    const r = await publishToInstagram(cfg, token, conn.ig_user_id, { imageUrls: urls, caption, productIds });
    await audit(me, `Publicó “${product.name}” en Instagram (${images.length} foto${images.length > 1 ? "s" : ""}${productIds.length ? ", con etiqueta de producto" : ""})`, args, true, { media_id: r.mediaId, permalink: r.permalink });
    revalidateTag(META_TAG, { expire: 0 });
    return { ok: true, message: "Publicado en Instagram.", permalink: r.permalink };
  } catch (e) {
    if (isAuthError(e)) await markNeedsReconnect(e instanceof Error ? e.message : "Token inválido");
    const message = e instanceof MetaError || !(e instanceof Error) ? metaErrorMessage(e) : e.message;
    await audit(me, `Falló publicar “${product.name}” en Instagram`, args, false, { error: message.slice(0, 300) });
    return { ok: false, message };
  }
}
