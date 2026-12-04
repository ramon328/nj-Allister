"use server";

import { revalidatePath } from "next/cache";
import sharp from "sharp";
import { z } from "zod";
import { assertAdmin, type SessionProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { slugify } from "@/lib/format";
import { rateAllow } from "@/features/assistant/server/guard";
import { productSchema } from "../schemas";
import { docxText, parseSheet, pdfText, textToRows } from "./extract";
import { fileKind, IMPORT_MAX_BYTES, IMPORT_MAX_FILES, parseOptions, SKU_RE, type CommitResult, type CommitRow, type ExtractResult, type ImportImage } from "./shared";

const BUCKET = "importaciones";
const batchId = z.string().uuid();

const prefix = (me: SessionProfile, batch: string) => `${me.id}/${batch}/`;
const safeName = (name: string) => name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-100) || "archivo";

/* ---------------- 1. URLs firmadas de subida (los archivos no pasan por la función) ---------------- */

const uploadReq = z.array(z.object({ name: z.string().min(1).max(200), size: z.number().int().min(1) })).min(1).max(IMPORT_MAX_FILES);

export type PrepareResult = { ok: true; batch: string; uploads: Array<{ name: string; path: string; url: string }> } | { ok: false; error: string };

export async function prepareImportUploads(files: Array<{ name: string; size: number }>): Promise<PrepareResult> {
  const me = await assertAdmin();
  const parsed = uploadReq.safeParse(files);
  if (!parsed.success) return { ok: false, error: `Sube entre 1 y ${IMPORT_MAX_FILES} archivos.` };
  for (const f of parsed.data) {
    if (!fileKind(f.name)) return { ok: false, error: `${f.name}: formato no soportado.` };
    if (f.size > IMPORT_MAX_BYTES) return { ok: false, error: `${f.name} supera 20 MB.` };
  }
  if (!(await rateAllow(`importar:${me.id}`, 15, 10, 100))) return { ok: false, error: "Demasiadas importaciones seguidas. Espera unos minutos." };
  const batch = crypto.randomUUID();
  const storage = createAdminClient().storage.from(BUCKET);
  const uploads: Array<{ name: string; path: string; url: string }> = [];
  for (const [i, f] of parsed.data.entries()) {
    const path = `${prefix(me, batch)}${String(i).padStart(2, "0")}-${safeName(f.name)}`;
    const { data, error } = await storage.createSignedUploadUrl(path);
    if (error || !data) return { ok: false, error: "No se pudo preparar la subida. Intenta de nuevo." };
    uploads.push({ name: f.name, path, url: data.signedUrl });
  }
  return { ok: true, batch, uploads };
}

/* ---------------- 2. Extracción ---------------- */

export async function extractImport(batch: string, files: Array<{ name: string; path: string }>): Promise<ExtractResult> {
  const me = await assertAdmin();
  if (!batchId.safeParse(batch).success) return { ok: false, error: "Importación inválida." };
  const pre = prefix(me, batch);
  const list = files.filter((f) => typeof f.path === "string" && f.path.startsWith(pre) && !f.path.includes("..")).slice(0, IMPORT_MAX_FILES);
  if (!list.length) return { ok: false, error: "No hay archivos para leer." };
  if (!(await rateAllow(`importar-leer:${me.id}`, 15, 10, 100))) return { ok: false, error: "Demasiadas lecturas seguidas. Espera unos minutos." };

  const storage = createAdminClient().storage.from(BUCKET);
  const result: Extract<ExtractResult, { ok: true }> = { ok: true, tables: [], aiRows: [], images: [], warnings: [] };
  const docPaths: string[] = [];

  await Promise.all(
    list.map(async ({ name, path }) => {
      const kind = fileKind(name);
      if (!kind) return;
      if (kind === "image") {
        const { data } = await storage.createSignedUrl(path, 60 * 60 * 2);
        if (data) result.images.push({ path, name, url: data.signedUrl } satisfies ImportImage);
        return;
      }
      docPaths.push(path);
      const { data: blob, error } = await storage.download(path);
      if (error || !blob) {
        result.warnings.push(`${name}: no se pudo leer el archivo subido.`);
        return;
      }
      const buf = Buffer.from(await blob.arrayBuffer());
      try {
        if (kind === "sheet") {
          const tables = parseSheet(buf, name);
          if (!tables.length) result.warnings.push(`${name}: la planilla no tiene filas.`);
          result.tables.push(...tables);
          return;
        }
        const text = kind === "pdf" ? await pdfText(buf) : kind === "docx" ? await docxText(buf) : buf.toString("utf8");
        const { rows, warnings } = await textToRows(text, name);
        result.aiRows.push(...rows.map((r) => ({ ...r, source: name })));
        result.warnings.push(...warnings);
      } catch (e) {
        console.error("[importar] extraer", name, e instanceof Error ? e.message : e);
        result.warnings.push(`${name}: no se pudo leer (¿archivo dañado o protegido con clave?).`);
      }
    }),
  );
  // Los documentos ya no se necesitan; las fotos quedan hasta aprobar o cancelar.
  if (docPaths.length) await storage.remove(docPaths);
  result.images.sort((a, b) => a.name.localeCompare(b.name, "es"));
  return result;
}

/* ---------------- 3. Aprobar (por lotes) ---------------- */

const commitRow = z.object({
  key: z.string().max(40),
  mode: z.enum(["create", "update"]),
  id: z.string().uuid().optional(),
  sku: z.string().max(40),
  name: z.string().max(160),
  color: z.string().max(60),
  kind: z.enum(["sol", "optico", "lectura"]),
  collection: z.string().max(40),
  price: z.number().int().min(0).max(9_999_999).nullable(),
  compare: z.number().int().min(0).max(9_999_999).nullable(),
  stock: z.number().int().min(0).max(99_999).nullable(),
  description: z.string().max(4000),
  options: z.string().max(2000),
  active: z.boolean(),
  photos: z.array(z.string().max(300)).max(10),
});
const commitReq = z.array(commitRow).min(1).max(10);

function revalidateCatalog() {
  revalidatePath("/");
  revalidatePath("/coleccion");
  revalidatePath("/admin/productos");
}

/** Copia las fotos del lote al bucket público `productos/<SKU>/` como webp 1600 px. */
async function publishPhotos(paths: string[], sku: string): Promise<string[]> {
  if (!paths.length) return [];
  const priv = createAdminClient().storage.from(BUCKET);
  const pub = (await createClient()).storage.from("productos");
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, "");
  const urls: string[] = [];
  for (const p of paths) {
    const { data: blob } = await priv.download(p);
    if (!blob) continue;
    const buf = await sharp(Buffer.from(await blob.arrayBuffer())).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
    const name = `${sku}/i-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.webp`;
    const { error } = await pub.upload(name, buf, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
    if (error) throw new Error(`foto: ${error.message}`);
    urls.push(`${base}/storage/v1/object/public/productos/${name}`);
  }
  return urls;
}

async function uniqueSlug(supabase: Awaited<ReturnType<typeof createClient>>, base: string): Promise<string> {
  const root = (base || "producto").slice(0, 80).replace(/-+$/, "");
  const { data } = await supabase.from("products").select("slug").like("slug", `${root}%`).limit(200);
  const taken = new Set((data ?? []).map((r) => r.slug));
  if (!taken.has(root)) return root;
  for (let i = 2; i < 500; i++) if (!taken.has(`${root}-${i}`)) return `${root}-${i}`;
  return `${root}-${crypto.randomUUID().slice(0, 6)}`;
}

async function createOne(r: z.infer<typeof commitRow>, photos: string[]): Promise<CommitResult> {
  const supabase = await createClient();
  const sku = r.sku.trim().toUpperCase();
  if (!SKU_RE.test(sku)) return { key: r.key, ok: false, name: r.name, mode: r.mode, message: "SKU inválido." };
  if (r.price === null || r.price <= 0) return { key: r.key, ok: false, name: r.name, mode: r.mode, message: "Falta el precio." };
  const options = parseOptions(r.options);
  const parsed = productSchema.safeParse({
    sku,
    slug: await uniqueSlug(supabase, slugify(`${r.name} ${r.color}`) || sku.toLowerCase()),
    name: r.name,
    color_label: r.color,
    kind: r.kind,
    description: r.description,
    price_clp: r.price,
    compare_price_clp: r.compare ?? undefined,
    stock: r.stock ?? 0,
    active: r.active ? "on" : undefined,
    options: options.length ? JSON.stringify(options) : undefined,
    collections: z.string().uuid().safeParse(r.collection).success ? [r.collection] : [],
  });
  if (!parsed.success) return { key: r.key, ok: false, name: r.name, mode: r.mode, message: parsed.error.issues.map((i) => i.message).join(" · ") };
  const { collections, ...p } = parsed.data;
  const urls = await publishPhotos(photos, sku);
  const { data, error } = await supabase
    .from("products")
    .insert({ ...p, image_url: urls[0] ?? null, gallery_images: urls.slice(1) })
    .select("id")
    .single();
  if (error || !data) {
    if (urls.length) await supabase.storage.from("productos").remove(urls.map((u) => u.split("/productos/")[1] ?? "").filter(Boolean));
    return { key: r.key, ok: false, name: r.name, mode: r.mode, message: error?.message.includes("duplicate") ? "Ya existe un producto con ese SKU o slug." : (error?.message ?? "No se pudo crear.") };
  }
  if (collections.length) await supabase.rpc("set_product_collections", { p_product: data.id, p_collections: collections });
  return { key: r.key, ok: true, id: data.id, name: p.name, mode: r.mode };
}

async function updateOne(r: z.infer<typeof commitRow>, photos: string[]): Promise<CommitResult> {
  const fail = (message: string): CommitResult => ({ key: r.key, ok: false, name: r.name, mode: r.mode, message });
  if (!r.id) return fail("Producto inválido.");
  const supabase = await createClient();
  const { data: cur } = await supabase.from("products").select("id, sku, name, price_clp, compare_price_clp, image_url, gallery_images").eq("id", r.id).maybeSingle();
  if (!cur || cur.sku !== r.sku.trim().toUpperCase()) return fail("El producto ya no coincide con el SKU. Recarga la página.");
  // Solo stock y precios: lo vacío en el archivo = se mantiene.
  const price = r.price ?? cur.price_clp;
  const compare = r.compare ?? cur.compare_price_clp;
  if (price <= 0) return fail("Precio inválido.");
  const patch: { price_clp: number; compare_price_clp: number | null; stock?: number; image_url?: string | null; gallery_images?: string[] } = {
    price_clp: price,
    compare_price_clp: compare && compare > price ? compare : null,
  };
  if (r.stock !== null) patch.stock = r.stock;
  const urls = await publishPhotos(photos, cur.sku);
  if (urls.length) {
    if (cur.image_url) patch.gallery_images = [...cur.gallery_images, ...urls].slice(0, 40);
    else {
      patch.image_url = urls[0];
      patch.gallery_images = [...cur.gallery_images, ...urls.slice(1)].slice(0, 40);
    }
  }
  const { error } = await supabase.from("products").update(patch).eq("id", cur.id);
  if (error) return fail(error.message);
  return { key: r.key, ok: true, id: cur.id, name: cur.name, mode: r.mode };
}

export async function commitImport(batch: string, rows: CommitRow[]): Promise<{ ok: true; results: CommitResult[] } | { ok: false; error: string }> {
  const me = await assertAdmin();
  if (!batchId.safeParse(batch).success) return { ok: false, error: "Importación inválida." };
  const parsed = commitReq.safeParse(rows);
  if (!parsed.success) return { ok: false, error: "Datos inválidos." };
  if (!(await rateAllow(`importar-ok:${me.id}`, 120, 10, 1000))) return { ok: false, error: "Demasiadas escrituras seguidas. Espera unos minutos." };
  const pre = prefix(me, batch);
  const results: CommitResult[] = [];
  for (const r of parsed.data) {
    const photos = r.photos.filter((p) => p.startsWith(pre) && !p.includes(".."));
    try {
      results.push(r.mode === "create" ? await createOne(r, photos) : await updateOne(r, photos));
    } catch (e) {
      results.push({ key: r.key, ok: false, name: r.name, mode: r.mode, message: e instanceof Error ? e.message : "Error inesperado." });
    }
  }
  const created = results.filter((x) => x.ok && x.mode === "create").length;
  const updated = results.filter((x) => x.ok && x.mode === "update").length;
  const failed = results.filter((x) => !x.ok).length;
  const { error } = await createAdminClient()
    .from("admin_audit_log")
    .insert({
      user_id: me.id,
      user_email: me.email,
      source: "panel",
      tool: "importar_productos",
      summary: `Importación: ${created} creados, ${updated} actualizados${failed ? `, ${failed} con error` : ""}.`,
      args: { batch, rows: parsed.data.map((r) => ({ sku: r.sku, mode: r.mode, price: r.price, compare: r.compare, stock: r.stock, active: r.active, photos: r.photos.length })) } as Json,
      ok: failed === 0,
      result: { results } as unknown as Json,
    });
  if (error) console.error("[importar] auditoría", error.message);
  revalidateCatalog();
  return { ok: true, results };
}

/* ---------------- 4. Limpieza ---------------- */

/** Borra los archivos del lote (al cancelar o al terminar). */
export async function discardImport(batch: string): Promise<void> {
  const me = await assertAdmin();
  if (!batchId.safeParse(batch).success) return;
  const storage = createAdminClient().storage.from(BUCKET);
  const pre = prefix(me, batch);
  const { data } = await storage.list(pre.slice(0, -1), { limit: 100 });
  if (data?.length) await storage.remove(data.map((f) => `${pre}${f.name}`));
}

