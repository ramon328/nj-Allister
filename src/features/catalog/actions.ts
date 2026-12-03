"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { CMS_TAGS } from "@/features/cms/tags";
import { redirect } from "next/navigation";
import { z } from "zod";
import sharp from "sharp";
import { createClient } from "@/lib/supabase/server";
import { assertAdmin, assertSuperadmin } from "@/lib/auth/session";
import { flatten, type FormState } from "@/lib/form-state";
import { bulkPresetSchema, collectionSchema, presetSchema, productSchema, promoSchema, settingsSchema } from "./schemas";
import { applyPreset, findPresetTargets } from "./presets";

function revalidateCatalog(slug?: string) {
  revalidatePath("/");
  revalidatePath("/coleccion");
  revalidatePath("/admin/productos");
  if (slug) revalidatePath(`/lentes/${slug}`);
}

function parseProduct(formData: FormData) {
  const raw = Object.fromEntries(formData) as Record<string, unknown>;
  raw.collections = formData.getAll("collections").map(String);
  return productSchema.safeParse(raw);
}

export async function createProduct(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = parseProduct(formData);
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos." };
  const { collections, ...p } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.from("products").insert(p).select("id").single();
  if (error) return { status: "error", message: error.message.includes("duplicate") ? "Ya existe un producto con ese SKU o slug." : error.message };
  await supabase.rpc("set_product_collections", { p_product: data.id, p_collections: collections });
  revalidateCatalog(p.slug);
  redirect(`/admin/productos/${data.id}?ok=1`);
}

export async function updateProduct(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (!id.success) return { status: "error", message: "Producto inválido." };
  const parsed = parseProduct(formData);
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos." };
  const { collections, ...p } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("products").update(p).eq("id", id.data);
  if (error) return { status: "error", message: error.message.includes("duplicate") ? "Ya existe un producto con ese SKU o slug." : error.message };
  await supabase.rpc("set_product_collections", { p_product: id.data, p_collections: collections });
  revalidateCatalog(p.slug);
  revalidatePath(`/admin/productos/${id.data}`);
  return { status: "success", message: "Producto guardado." };
}

export async function setProductStock(id: string, stock: number): Promise<FormState> {
  await assertAdmin();
  if (!z.string().uuid().safeParse(id).success || !Number.isInteger(stock) || stock < 0) return { status: "error", message: "Valor inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("products").update({ stock }).eq("id", id);
  revalidateCatalog();
  return error ? { status: "error", message: error.message } : { status: "success" };
}

export async function deleteProduct(id: string): Promise<FormState> {
  await assertSuperadmin();
  if (!z.string().uuid().safeParse(id).success) return { status: "error", message: "Producto inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("products").delete().eq("id", id);
  if (error) return { status: "error", message: error.message.includes("violates foreign key") ? "Tiene pedidos asociados: desactívalo en vez de borrarlo." : error.message };
  revalidateCatalog();
  redirect("/admin/productos");
}

/** Sube fotos desde el computador al bucket `productos/<SKU>/`, normalizadas a webp 1600px. */
export async function uploadProductPhotos(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (!id.success) return { status: "error", message: "Producto inválido." };
  const files = formData.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 30);
  if (files.length === 0) return { status: "error", message: "Elige al menos una foto." };
  const supabase = await createClient();
  const { data: product } = await supabase.from("products").select("id, sku, image_url, gallery_images").eq("id", id.data).maybeSingle();
  if (!product) return { status: "error", message: "Producto no encontrado." };
  const urls: string[] = [];
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, "");
  for (const f of files) {
    if (f.size > 25 * 1024 * 1024) return { status: "error", message: `${f.name} supera 25 MB.` };
    let buf: Buffer;
    try {
      buf = await sharp(Buffer.from(await f.arrayBuffer())).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
    } catch {
      return { status: "error", message: `${f.name} no es una imagen válida.` };
    }
    const name = `${product.sku}/u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.webp`;
    const { error } = await supabase.storage.from("productos").upload(name, buf, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
    if (error) return { status: "error", message: `No se pudo subir ${f.name}: ${error.message}` };
    urls.push(`${base}/storage/v1/object/public/productos/${name}`);
  }
  const gallery = [...product.gallery_images, ...urls].slice(0, 40);
  const update = product.image_url ? { gallery_images: gallery } : { image_url: urls[0], gallery_images: gallery.slice(1) };
  await supabase.from("products").update(update).eq("id", id.data);
  revalidateCatalog();
  revalidatePath(`/admin/productos/${id.data}`);
  return { status: "success", message: `${urls.length} foto(s) subida(s).` };
}

export async function saveCollection(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = collectionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos." };
  const { id, ...c } = parsed.data;
  const supabase = await createClient();
  const { error } = id ? await supabase.from("collections").update(c).eq("id", id) : await supabase.from("collections").insert(c);
  if (error) return { status: "error", message: error.message.includes("duplicate") ? "Ya existe una colección con ese slug." : error.message };
  revalidateCatalog();
  revalidatePath("/admin/colecciones");
  return { status: "success", message: "Colección guardada." };
}

export async function saveSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = settingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos." };
  const supabase = await createClient();
  const { error } = await supabase.from("shop_settings").update(parsed.data).eq("id", 1);
  if (error) return { status: "error", message: error.message };
  // El WhatsApp se copia a site_settings (trigger de 0008): refresca también el contacto del CMS.
  revalidateTag(CMS_TAGS.settings, { expire: 0 });
  revalidatePath("/", "layout");
  return { status: "success", message: "Configuración guardada." };
}

export async function savePromo(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = promoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos." };
  const supabase = await createClient();
  const { error } = await supabase.from("promo_codes").upsert(parsed.data, { onConflict: "code" });
  if (error) return { status: "error", message: error.message };
  revalidatePath("/admin/descuentos");
  return { status: "success", message: "Código guardado." };
}

export async function deletePromo(code: string): Promise<void> {
  await assertAdmin();
  const supabase = await createClient();
  await supabase.from("promo_codes").delete().eq("code", code);
  revalidatePath("/admin/descuentos");
}

/* ----- Opciones de producto (0010) ----- */

export async function savePreset(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = presetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos del preset." };
  const { id, ...preset } = parsed.data;
  const supabase = await createClient();
  const { error } = id ? await supabase.from("option_presets").update(preset).eq("id", id) : await supabase.from("option_presets").insert(preset);
  if (error) return { status: "error", message: error.message.includes("duplicate") ? "Ya existe un preset con ese slug." : error.message };
  // El texto de cristales se hereda en vivo: refresca las fichas.
  revalidateCatalog();
  revalidatePath("/lentes/[slug]", "page");
  return { status: "success", message: id ? "Preset guardado. Las fichas que lo heredan ya muestran el texto nuevo." : "Preset creado." };
}

export type BulkPresetState = FormState & { count?: number; applied?: boolean };

/** Aplica (o quita) un preset a una colección/tipo. Con dry_run=1 solo cuenta. */
export async function bulkApplyPreset(_prev: BulkPresetState, formData: FormData): Promise<BulkPresetState> {
  await assertAdmin();
  const parsed = bulkPresetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: parsed.error.issues[0]?.message ?? "Revisa los campos." };
  const d = parsed.data;
  const supabase = await createClient();
  const { data: preset } = await supabase.from("option_presets").select("id, name, options").eq("id", d.preset_id).maybeSingle();
  if (!preset) return { status: "error", message: "Preset no encontrado." };
  const targets = await findPresetTargets(supabase, { collectionId: d.collection_id, kind: d.kind });
  const ids = targets.filter((t) => (d.mode === "aplicar" ? t.presetId !== preset.id || !t.hasOptions : t.hasOptions)).map((t) => t.id);
  if (formData.get("dry_run") === "1") {
    return { status: "idle", count: ids.length, message: ids.length ? `${d.mode === "aplicar" ? "Se aplicará" : "Se quitarán las opciones"} a ${ids.length} de ${targets.length} producto(s).` : `Los ${targets.length} producto(s) ya están así.` };
  }
  if (formData.get("expected") !== String(ids.length)) return { status: "error", message: "La cantidad cambió desde que revisaste. Vuelve a revisar." };
  const n = await applyPreset(supabase, preset, ids, d.mode);
  revalidateCatalog();
  revalidatePath("/lentes/[slug]", "page");
  return { status: "success", applied: true, count: n, message: `${d.mode === "aplicar" ? `"${preset.name}" aplicado` : "Opciones quitadas"} en ${n} producto(s).` };
}

const urlList = z.array(z.string().min(1).max(600)).max(41);

/** Galería del editor: reordenar, elegir principal o quitar fotos (solo URLs que ya tenía). */
export async function setProductPhotos(id: string, urls: string[]): Promise<FormState> {
  await assertAdmin();
  const okId = z.string().uuid().safeParse(id);
  const okUrls = urlList.safeParse(urls);
  if (!okId.success || !okUrls.success) return { status: "error", message: "Datos inválidos." };
  const supabase = await createClient();
  const { data: p } = await supabase.from("products").select("slug, image_url, gallery_images").eq("id", okId.data).maybeSingle();
  if (!p) return { status: "error", message: "Producto no encontrado." };
  const known = new Set([p.image_url, ...p.gallery_images].filter((u): u is string => Boolean(u)));
  const next = [...new Set(okUrls.data)];
  if (next.some((u) => !known.has(u))) return { status: "error", message: "Hay una foto que no pertenece al producto. Recarga la página." };
  const { error } = await supabase.from("products").update({ image_url: next[0] ?? null, gallery_images: next.slice(1) }).eq("id", okId.data);
  if (error) return { status: "error", message: error.message };
  revalidateCatalog(p.slug);
  revalidatePath(`/admin/productos/${okId.data}`);
  return { status: "success", message: "Fotos guardadas." };
}

/** Cambio rápido de estado desde la cabecera del editor. */
export async function setProductFlags(id: string, flags: { active?: boolean; featured?: boolean }): Promise<FormState> {
  await assertAdmin();
  if (!z.string().uuid().safeParse(id).success) return { status: "error", message: "Producto inválido." };
  const patch: { active?: boolean; featured?: boolean } = {};
  if (typeof flags.active === "boolean") patch.active = flags.active;
  if (typeof flags.featured === "boolean") patch.featured = flags.featured;
  if (!Object.keys(patch).length) return { status: "error", message: "Nada que cambiar." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("products").update(patch).eq("id", id).select("slug").maybeSingle();
  if (error || !data) return { status: "error", message: error?.message ?? "Producto no encontrado." };
  revalidateCatalog(data.slug);
  revalidatePath(`/admin/productos/${id}`);
  return { status: "success", message: patch.active === undefined ? "Destacado actualizado." : patch.active ? "Ahora es visible en la tienda." : "Producto oculto." };
}

/* ----- Acciones masivas del listado (/admin/productos) ----- */
export type BulkProductOp =
  | { op: "mostrar" | "ocultar" }
  | { op: "coleccion-agregar" | "coleccion-quitar"; collectionId: string }
  | { op: "preset"; presetId: string };

const bulkProductsSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  action: z.discriminatedUnion("op", [
    z.object({ op: z.enum(["mostrar", "ocultar"]) }),
    z.object({ op: z.enum(["coleccion-agregar", "coleccion-quitar"]), collectionId: z.string().uuid() }),
    z.object({ op: z.literal("preset"), presetId: z.string().uuid() }),
  ]),
});

/** Mostrar/ocultar, agregar/quitar de una colección o aplicar un preset de opciones a varios productos. */
export async function bulkProducts(ids: string[], action: BulkProductOp): Promise<FormState> {
  await assertAdmin();
  const parsed = bulkProductsSchema.safeParse({ ids, action });
  if (!parsed.success) return { status: "error", message: "Selección inválida." };
  const { ids: list, action: a } = parsed.data;
  const supabase = await createClient();
  const n = list.length;
  const noun = n === 1 ? "producto" : "productos";
  if (a.op === "mostrar" || a.op === "ocultar") {
    const { data, error } = await supabase.from("products").update({ active: a.op === "mostrar" }).in("id", list).select("id");
    if (error) return { status: "error", message: "No se pudo actualizar. Intenta de nuevo." };
    revalidateCatalog();
    revalidatePath("/lentes/[slug]", "page");
    return { status: "success", message: `${data?.length ?? 0} ${noun} ${a.op === "mostrar" ? "visibles en la tienda" : "ocultos"}.` };
  }
  if (a.op === "coleccion-agregar" || a.op === "coleccion-quitar") {
    const { data: col } = await supabase.from("collections").select("name").eq("id", a.collectionId).maybeSingle();
    if (!col) return { status: "error", message: "Colección no encontrada." };
    const { error } = a.op === "coleccion-agregar"
      ? await supabase.from("product_collections").upsert(list.map((product_id) => ({ product_id, collection_id: a.collectionId })), { onConflict: "product_id,collection_id", ignoreDuplicates: true })
      : await supabase.from("product_collections").delete().eq("collection_id", a.collectionId).in("product_id", list);
    if (error) return { status: "error", message: "No se pudo cambiar la colección. Intenta de nuevo." };
    revalidateCatalog();
    revalidatePath("/admin/colecciones");
    return { status: "success", message: `${n} ${noun} ${a.op === "coleccion-agregar" ? "agregados a" : "quitados de"} ${col.name}.` };
  }
  if (a.op !== "preset") return { status: "error", message: "Acción inválida." };
  const { data: preset } = await supabase.from("option_presets").select("id, name, options").eq("id", a.presetId).maybeSingle();
  if (!preset) return { status: "error", message: "Preset no encontrado." };
  const changed = await applyPreset(supabase, preset, list, "aplicar");
  revalidateCatalog();
  revalidatePath("/lentes/[slug]", "page");
  return { status: "success", message: `"${preset.name}" aplicado en ${changed} ${changed === 1 ? "producto" : "productos"}.` };
}
