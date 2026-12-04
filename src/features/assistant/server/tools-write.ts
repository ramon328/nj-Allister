import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { publicEnv } from "@/lib/env";
import { slugify } from "@/lib/format";
import { initialFormState, type FormState } from "@/lib/form-state";
import { productSchema, promoSchema } from "@/features/catalog/schemas";
import { createProduct, saveCollection, savePromo, saveSettings, setProductStock, updateProduct } from "@/features/catalog/actions";
import { adminUpdateOrder } from "@/features/orders/actions";
import { ORDER_STATUS_LABEL, ORDER_STATUSES, ORDER_TRANSITIONS } from "@/features/orders/schemas";
import { getOrderAdmin } from "@/features/orders/queries";
import { resendOrderMail } from "@/features/orders/mail";
import { saveMailTemplate, sendMailTest, toggleMailTemplate } from "@/features/mail/actions";
import { getMailSettings } from "@/features/mail/settings";
import { MAIL_TEMPLATE_INFO, MAIL_TEMPLATE_KEYS, ORDER_MAIL_KINDS } from "@/features/mail/keys";
import { defaultTemplateCopy } from "@/features/mail/templates";
import { adminGetProduct, adminListCollections, getSettings } from "@/features/catalog/queries";
import type { MailTemplateKey, OrderMailKind } from "@/features/mail/types";
import type { CollectionView, OrderStatus, ProductRow } from "@/lib/supabase/database.types";
import { computeCompare, computePrice } from "../pricing";
import type { PreviewBlock } from "../types";
import { defineWrite, type ExecResult } from "./define";
import { clp, findProducts, imageUrlSchema, isNextRedirect, KIND_LABEL, maskEmail, productFilterSchema, resolveProduct, revalidateCatalog, toFormData } from "./helpers";
import { rateAllow } from "./guard";
import { applyPreset } from "@/features/catalog/presets";
import { resolveOrderId } from "./tools-read";
import { savePromotion } from "@/features/promotions/actions";
import { chileLocalToIso, isoToChileLocal } from "@/features/promotions/schemas";
import type { PromotionRow } from "@/lib/supabase/database.types";

/** Tope por acción masiva. */
export const MAX_BULK = 200;
const SAMPLE_ROWS = 25;

export const fromFormState = (s: FormState, fallback: string): ExecResult => ({
  ok: s.status === "success",
  message: s.status === "success" ? fallback : (s.message ?? "No se pudo guardar."),
  details: s.fieldErrors ? Object.fromEntries(Object.entries(s.fieldErrors).filter(([, v]) => v !== undefined)) as Record<string, string> : undefined,
});

const yesNo = (b: boolean) => (b ? "Sí" : "No");
const list = (a: string[]) => (a.length ? a.join(", ") : "—");
const refsSchema = z.array(z.string().trim().min(1).max(100)).max(MAX_BULK);

/* ---------------------------------------------------------------------------
   Formulario de producto: el mismo que envía /admin/productos (FormData).
   Así crear/editar pasan por createProduct/updateProduct y su productSchema.
   ------------------------------------------------------------------------- */

const productFormSchema = z.object({
  sku: z.string(),
  slug: z.string(),
  name: z.string(),
  model_code: z.string(),
  color_label: z.string(),
  color_hex: z.string(),
  kind: z.enum(["sol", "optico", "lectura"]),
  description: z.string(),
  features: z.string(),
  price_clp: z.number().int(),
  compare_price_clp: z.number().int().nullable(),
  image_url: z.string(),
  gallery_images: z.string(),
  stock: z.number().int(),
  active: z.boolean(),
  featured: z.boolean(),
  tags: z.string(),
  collections: z.array(z.string().uuid()),
});
export type ProductForm = z.infer<typeof productFormSchema>;

export function productToForm(p: ProductRow, collections: string[]): ProductForm {
  return {
    sku: p.sku,
    slug: p.slug,
    name: p.name,
    model_code: p.model_code ?? "",
    color_label: p.color_label ?? "",
    color_hex: p.color_hex ?? "",
    kind: p.kind,
    description: p.description ?? "",
    features: p.features.join("\n"),
    price_clp: p.price_clp,
    compare_price_clp: p.compare_price_clp,
    image_url: p.image_url ?? "",
    gallery_images: p.gallery_images.join("\n"),
    stock: p.stock,
    active: p.active,
    featured: p.featured,
    tags: p.tags.join(", "),
    collections,
  };
}

export const formFields = (f: ProductForm) => ({ ...f, compare_price_clp: f.compare_price_clp ?? "", collections: f.collections });

/** Valida con el mismo productSchema del panel. Devuelve el error legible o null. */
export function validateProductForm(f: ProductForm): string | null {
  const raw: Record<string, unknown> = { ...formFields(f), active: f.active ? "on" : undefined, featured: f.featured ? "on" : undefined, compare_price_clp: f.compare_price_clp === null ? "" : String(f.compare_price_clp) };
  const r = productSchema.safeParse(raw);
  return r.success ? null : r.error.issues.map((i) => `${String(i.path[0] ?? "")}: ${i.message}`).join("; ");
}

async function collectionIdsBySlug(slugs: string[]): Promise<{ ids: string[]; missing: string[]; cols: CollectionView[] }> {
  const cols = await adminListCollections();
  const ids: string[] = [];
  const missing: string[] = [];
  for (const s of slugs) {
    const c = cols.find((x) => x.slug === s.trim().toLowerCase() || x.id === s.trim());
    if (c) ids.push(c.id);
    else missing.push(s);
  }
  return { ids: [...new Set(ids)], missing, cols };
}

export async function productCollectionIds(productId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("product_collections").select("collection_id").eq("product_id", productId);
  return (data ?? []).map((r) => r.collection_id);
}

const productFieldsArgs = {
  nombre: z.string().trim().min(1).max(160).optional(),
  tipo: z.enum(["sol", "optico", "lectura"]).optional(),
  precio: z.number().int().min(0).max(9_999_999).optional().describe("CLP entero"),
  precio_tachado: z.number().int().min(0).max(9_999_999).nullable().optional().describe("Precio 'antes' (debe ser mayor al precio). null lo quita."),
  stock: z.number().int().min(0).max(99_999).optional(),
  visible: z.boolean().optional(),
  destacado: z.boolean().optional(),
  descripcion: z.string().trim().max(4000).nullable().optional(),
  caracteristicas: z.array(z.string().trim().max(200)).max(12).optional().describe("Una característica por elemento."),
  color: z.string().trim().max(60).nullable().optional().describe("Nombre del color, p. ej. 'Negro mate'."),
  color_hex: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  codigo_modelo: z.string().trim().max(32).nullable().optional().describe("Agrupa colores del mismo modelo."),
  etiquetas: z.array(z.string().trim().max(40)).max(20).optional(),
  colecciones: z.array(z.string().trim().max(64)).max(20).optional().describe("Slugs de colecciones (reemplaza las actuales)."),
};

function diffProduct(before: ProductForm | null, after: ProductForm, colName: (id: string) => string): PreviewBlock {
  const rows: Array<{ label: string; before?: string | null; after: string }> = [];
  const add = (label: string, b: string | null | undefined, a: string) => {
    if (before === null) rows.push({ label, after: a });
    else if (b !== a) rows.push({ label, before: b ?? "—", after: a });
  };
  const b = before;
  add("Nombre", b?.name, after.name);
  add("SKU", b?.sku, after.sku);
  add("Slug (URL)", b?.slug, after.slug);
  add("Tipo", b ? KIND_LABEL[b.kind] : null, KIND_LABEL[after.kind]);
  add("Precio", b ? clp(b.price_clp) : null, clp(after.price_clp));
  add("Precio tachado", b ? clp(b.compare_price_clp) : null, clp(after.compare_price_clp));
  add("Stock", b ? String(b.stock) : null, String(after.stock));
  add("Visible en la tienda", b ? yesNo(b.active) : null, yesNo(after.active));
  add("Destacado", b ? yesNo(b.featured) : null, yesNo(after.featured));
  add("Color", b?.color_label || "—", after.color_label || "—");
  add("Código de modelo", b?.model_code || "—", after.model_code || "—");
  add("Descripción", b?.description || "—", after.description || "—");
  add("Características", b ? b.features.split("\n").filter(Boolean).join(" · ") || "—" : null, after.features.split("\n").filter(Boolean).join(" · ") || "—");
  add("Etiquetas", b?.tags || "—", after.tags || "—");
  add("Colecciones", b ? list(b.collections.map(colName)) : null, list(after.collections.map(colName)));
  const photos = (f: ProductForm) => [f.image_url, ...f.gallery_images.split("\n")].filter(Boolean).length;
  add("Fotos", b ? String(photos(b)) : null, String(photos(after)));
  return { kind: "fields", rows };
}

/* --------------------------------- precios --------------------------------- */

const priceItem = z.object({
  id: z.string().uuid(),
  sku: z.string(),
  slug: z.string(),
  name: z.string(),
  before: z.object({ price: z.number().int(), compare: z.number().int().nullable() }),
  after: z.object({ price: z.number().int().min(0).max(9_999_999), compare: z.number().int().min(0).max(9_999_999).nullable() }),
});

const actualizarPrecio = defineWrite({
  name: "actualizar_precio",
  description:
    "PROPONE cambiar el precio de uno o varios productos (lista o filtro, máx. 200). Operación: fijar (precio final), porcentaje (-20 = baja 20%) o monto (-5000 = baja $5.000). El usuario debe confirmar.",
  schema: z
    .object({
      productos: refsSchema.optional().describe("ids, SKUs o slugs"),
      filtro: productFilterSchema.optional().describe("Alternativa a la lista: todos los que cumplan el filtro."),
      operacion: z.enum(["fijar", "porcentaje", "monto"]),
      valor: z.number().describe("fijar: precio CLP; porcentaje: p. ej. -20; monto: p. ej. -5000"),
      precio_tachado: z.enum(["mantener", "quitar", "usar_precio_anterior"]).optional().describe("usar_precio_anterior = mostrar el precio actual tachado (oferta). Por defecto: mantener."),
      redondeo: z.enum(["ninguno", "10", "100", "990"]).optional().describe("990 = terminar en 990 (p. ej. 24.990)."),
      tachado_clp: z.number().int().min(0).max(9_999_999).nullable().optional().describe("Precio tachado exacto (CLP) para todos; null lo quita. Si se indica, reemplaza a precio_tachado."),
    })
    .refine((d) => d.productos?.length || d.filtro, { message: "Indica productos o un filtro." })
    .refine((d) => d.operacion !== "fijar" || (Number.isInteger(d.valor) && d.valor >= 0), { message: "El precio debe ser un entero positivo en CLP." }),
  payload: z.object({ items: z.array(priceItem).min(1).max(MAX_BULK) }),
  prepare: async (a) => {
    const { items, total, missing } = await findProducts({ refs: a.productos, filter: a.filtro, limit: MAX_BULK + 1 });
    if (missing.length) return { error: `No encontré: ${missing.slice(0, 10).join(", ")}.` };
    if (!items.length) return { error: "Ningún producto cumple ese criterio." };
    if (total > MAX_BULK) return { error: `Son ${total} productos; el máximo por acción es ${MAX_BULK}. Acota el filtro.` };
    const changes: z.infer<typeof priceItem>[] = [];
    const invalid: string[] = [];
    for (const p of items) {
      const price = computePrice(p.price_clp, a.operacion, a.valor, a.redondeo ?? "ninguno");
      if (price === null) {
        invalid.push(p.sku);
        continue;
      }
      const compare = a.tachado_clp !== undefined ? a.tachado_clp : computeCompare(p.price_clp, p.compare_price_clp, price, a.precio_tachado ?? "mantener");
      if (compare !== null && compare <= price) return { error: `El precio tachado (${clp(compare)}) debe ser mayor al nuevo precio de ${p.sku} (${clp(price)}).` };
      if (price === p.price_clp && compare === p.compare_price_clp) continue;
      changes.push({ id: p.id, sku: p.sku, slug: p.slug, name: p.name, before: { price: p.price_clp, compare: p.compare_price_clp }, after: { price, compare } });
    }
    if (invalid.length) return { error: `El precio quedaría inválido (negativo o muy alto) en: ${invalid.slice(0, 10).join(", ")}.` };
    if (!changes.length) return { error: "No hay cambios: los precios ya son esos." };
    const droppedCompare = changes.filter((c) => c.before.compare !== null && c.after.compare === null).length;
    const preview: PreviewBlock[] = [
      {
        kind: "table",
        title: `${changes.length} producto(s)`,
        columns: ["SKU", "Producto", "Precio", "Tachado"],
        rows: changes.slice(0, SAMPLE_ROWS).map((c) => [c.sku, c.name, `${clp(c.before.price)} → ${clp(c.after.price)}`, c.before.compare === c.after.compare ? clp(c.after.compare) : `${clp(c.before.compare)} → ${clp(c.after.compare)}`]),
        total: changes.length,
      },
    ];
    if (droppedCompare) preview.push({ kind: "note", tone: "warn", text: `${droppedCompare} producto(s) pierden el precio tachado (quedaría menor o igual al nuevo precio).` });
    const one = changes.length === 1 ? changes[0] : null;
    const summary = one ? `Precio de "${one.name}" (${one.sku}): ${clp(one.before.price)} → ${clp(one.after.price)}` : `Cambiar el precio de ${changes.length} productos`;
    return { summary, preview, payload: { items: changes } };
  },
  execute: async ({ items }) => {
    const supabase = await createClient();
    let ok = 0;
    const skipped: string[] = [];
    for (const it of items) {
      if (it.after.compare !== null && it.after.compare <= it.after.price) {
        skipped.push(`${it.sku} (tachado inválido)`);
        continue;
      }
      // Bloqueo optimista: solo si el precio sigue siendo el que se mostró en la propuesta.
      const { data, error } = await supabase.from("products").update({ price_clp: it.after.price, compare_price_clp: it.after.compare }).eq("id", it.id).eq("price_clp", it.before.price).select("id");
      if (error || !data?.length) skipped.push(`${it.sku}${error ? "" : " (cambió entretanto)"}`);
      else ok++;
    }
    revalidateCatalog(items.map((i) => i.slug));
    return { ok: ok > 0, message: `${ok} de ${items.length} precio(s) actualizados.${skipped.length ? ` Sin cambios: ${skipped.slice(0, 10).join(", ")}.` : ""}`, details: { actualizados: ok, omitidos: skipped } };
  },
});

/* ---------------------------------- stock ---------------------------------- */

const actualizarStock = defineWrite({
  name: "actualizar_stock",
  description: "PROPONE fijar o sumar/restar stock de uno o varios productos (máx. 50). El usuario debe confirmar.",
  schema: z.object({
    cambios: z
      .array(
        z
          .object({ producto: z.string().trim().min(1).max(100).describe("id, SKU o slug"), stock: z.number().int().min(0).max(99_999).optional().describe("Stock final"), sumar: z.number().int().min(-99_999).max(99_999).optional().describe("Ajuste relativo, p. ej. -2") })
          .refine((c) => (c.stock === undefined) !== (c.sumar === undefined), { message: "Usa stock o sumar (uno de los dos)." }),
      )
      .min(1)
      .max(50),
  }),
  payload: z.object({ items: z.array(z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), before: z.number().int(), after: z.number().int().min(0).max(99_999) })).min(1).max(50) }),
  prepare: async ({ cambios }) => {
    const items: Array<{ id: string; sku: string; name: string; before: number; after: number }> = [];
    for (const c of cambios) {
      const p = await resolveProduct(c.producto);
      if (!p) return { error: `No encontré el producto "${c.producto}".` };
      const after = c.stock ?? p.stock + (c.sumar ?? 0);
      if (after < 0 || after > 99_999) return { error: `El stock de ${p.sku} quedaría en ${after}.` };
      if (after !== p.stock) items.push({ id: p.id, sku: p.sku, name: p.name, before: p.stock, after });
    }
    if (!items.length) return { error: "No hay cambios de stock." };
    return {
      summary: items.length === 1 ? `Stock de "${items[0].name}" (${items[0].sku}): ${items[0].before} → ${items[0].after}` : `Cambiar el stock de ${items.length} productos`,
      preview: [{ kind: "table", columns: ["SKU", "Producto", "Stock"], rows: items.map((i) => [i.sku, i.name, `${i.before} → ${i.after}`]), total: items.length }],
      payload: { items },
    };
  },
  execute: async ({ items }) => {
    let ok = 0;
    const skipped: string[] = [];
    for (const it of items) {
      const cur = await adminGetProduct(it.id);
      if (!cur || cur.stock !== it.before) {
        skipped.push(`${it.sku} (cambió entretanto)`);
        continue;
      }
      const r = await setProductStock(it.id, it.after);
      if (r.status === "success") ok++;
      else skipped.push(`${it.sku}: ${r.message ?? "error"}`);
    }
    return { ok: ok > 0, message: `${ok} de ${items.length} stock(s) actualizados.${skipped.length ? ` Sin cambios: ${skipped.join(", ")}.` : ""}`, details: { actualizados: ok, omitidos: skipped } };
  },
});

/* ------------------------------- visibilidad ------------------------------- */

const cambiarVisibilidad = defineWrite({
  name: "cambiar_visibilidad",
  description: "PROPONE mostrar/ocultar productos en la tienda y/o marcarlos como destacados (lista o filtro, máx. 200). El usuario debe confirmar.",
  schema: z
    .object({
      productos: refsSchema.optional(),
      filtro: productFilterSchema.optional(),
      visible: z.boolean().optional(),
      destacado: z.boolean().optional(),
    })
    .refine((d) => d.productos?.length || d.filtro, { message: "Indica productos o un filtro." })
    .refine((d) => d.visible !== undefined || d.destacado !== undefined, { message: "Indica visible y/o destacado." }),
  payload: z.object({ ids: z.array(z.string().uuid()).min(1).max(MAX_BULK), slugs: z.array(z.string()), visible: z.boolean().optional(), destacado: z.boolean().optional() }),
  prepare: async (a) => {
    const { items, total, missing } = await findProducts({ refs: a.productos, filter: a.filtro, limit: MAX_BULK + 1 });
    if (missing.length) return { error: `No encontré: ${missing.slice(0, 10).join(", ")}.` };
    if (total > MAX_BULK) return { error: `Son ${total} productos; el máximo por acción es ${MAX_BULK}.` };
    const changed = items.filter((p) => (a.visible !== undefined && p.active !== a.visible) || (a.destacado !== undefined && p.featured !== a.destacado));
    if (!changed.length) return { error: "No hay cambios: ya están así." };
    const what = [a.visible !== undefined ? (a.visible ? "mostrar" : "ocultar") : null, a.destacado !== undefined ? (a.destacado ? "destacar" : "quitar de destacados") : null].filter(Boolean).join(" y ");
    return {
      summary: `${what[0].toUpperCase()}${what.slice(1)} ${changed.length} producto(s)`,
      preview: [
        {
          kind: "table",
          columns: ["SKU", "Producto", "Visible", "Destacado"],
          rows: changed.slice(0, SAMPLE_ROWS).map((p) => [p.sku, p.name, a.visible === undefined ? yesNo(p.active) : `${yesNo(p.active)} → ${yesNo(a.visible)}`, a.destacado === undefined ? yesNo(p.featured) : `${yesNo(p.featured)} → ${yesNo(a.destacado)}`]),
          total: changed.length,
        },
      ],
      payload: { ids: changed.map((p) => p.id), slugs: changed.map((p) => p.slug), visible: a.visible, destacado: a.destacado },
    };
  },
  execute: async (p) => {
    const supabase = await createClient();
    const patch: { active?: boolean; featured?: boolean } = {};
    if (p.visible !== undefined) patch.active = p.visible;
    if (p.destacado !== undefined) patch.featured = p.destacado;
    const { data, error } = await supabase.from("products").update(patch).in("id", p.ids).select("id");
    revalidateCatalog(p.slugs);
    if (error) return { ok: false, message: error.message };
    return { ok: true, message: `${data?.length ?? 0} producto(s) actualizados.`, details: { actualizados: data?.length ?? 0 } };
  },
});

/* ------------------------------ crear/editar ------------------------------- */

const crearProducto = defineWrite({
  name: "crear_producto",
  description:
    "PROPONE crear un producto nuevo. Nombre, tipo y precio son obligatorios; pide al usuario lo que falte (no inventes). Fotos: solo URLs de adjuntos del chat. Por defecto se crea oculto. El usuario debe confirmar.",
  schema: z.object({
    ...productFieldsArgs,
    nombre: z.string().trim().min(1).max(160),
    tipo: z.enum(["sol", "optico", "lectura"]),
    precio: z.number().int().min(0).max(9_999_999).describe("CLP entero"),
    sku: z.string().trim().max(40).optional().describe("Si no se indica, se genera desde el nombre."),
    fotos: z.array(imageUrlSchema).max(12).optional().describe("URLs de fotos adjuntas; la primera es la principal."),
  }),
  payload: z.object({ form: productFormSchema }),
  prepare: async (a) => {
    const slugBase = slugify([a.nombre, a.color].filter(Boolean).join(" ")) || "producto";
    const sku = (a.sku || `AE-${slugBase}`).toUpperCase().replace(/[^A-Z0-9._-]/g, "-").replace(/^[^A-Z0-9]+/, "").slice(0, 40);
    const supabase = await createClient();
    const { data: skuTaken } = await supabase.from("products").select("id").eq("sku", sku).maybeSingle();
    if (skuTaken) return { error: `Ya existe un producto con SKU ${sku}.` };
    let slug = slugBase.slice(0, 90);
    for (let i = 2; i < 30; i++) {
      const { data } = await supabase.from("products").select("id").eq("slug", slug).maybeSingle();
      if (!data) break;
      slug = `${slugBase.slice(0, 85)}-${i}`;
    }
    const { ids, missing, cols } = await collectionIdsBySlug(a.colecciones ?? []);
    if (missing.length) return { error: `No existen las colecciones: ${missing.join(", ")}.` };
    const fotos = a.fotos ?? [];
    const form: ProductForm = {
      sku,
      slug,
      name: a.nombre,
      model_code: a.codigo_modelo ?? "",
      color_label: a.color ?? "",
      color_hex: a.color_hex ?? "",
      kind: a.tipo,
      description: a.descripcion ?? "",
      features: (a.caracteristicas ?? []).join("\n"),
      price_clp: a.precio,
      compare_price_clp: a.precio_tachado ?? null,
      image_url: fotos[0] ?? "",
      gallery_images: fotos.slice(1).join("\n"),
      stock: a.stock ?? 0,
      active: a.visible ?? false,
      featured: a.destacado ?? false,
      tags: (a.etiquetas ?? []).join(", "),
      collections: ids,
    };
    const invalid = validateProductForm(form);
    if (invalid) return { error: `Datos inválidos: ${invalid}` };
    const preview: PreviewBlock[] = [diffProduct(null, form, (id) => cols.find((c) => c.id === id)?.name ?? id)];
    if (fotos.length) preview.push({ kind: "images", title: "Fotos", urls: fotos });
    else preview.push({ kind: "note", tone: "info", text: "Sin fotos: puedes adjuntarlas en el chat o subirlas después en /admin/productos." });
    return { summary: `Crear el producto "${form.name}" (${sku}) a ${clp(form.price_clp)}${form.active ? "" : ", oculto"}`, preview, payload: { form } };
  },
  execute: async ({ form }) => {
    const invalid = validateProductForm(form);
    if (invalid) return { ok: false, message: `Datos inválidos: ${invalid}` };
    try {
      const r = await createProduct(initialFormState, toFormData(formFields(form)));
      return fromFormState(r, "Producto creado.");
    } catch (e) {
      // createProduct redirige a la ficha al terminar bien.
      if (!isNextRedirect(e)) throw e;
      const created = await resolveProduct(form.sku);
      return { ok: true, message: `Producto "${form.name}" creado${form.active ? "" : " (oculto)"}.`, details: { id: created?.id ?? null, sku: form.sku, admin: created ? `/admin/productos/${created.id}` : null } };
    }
  },
});

const editarProducto = defineWrite({
  name: "editar_producto",
  description: "PROPONE editar un producto (solo los campos indicados). Para varias fotos nuevas usa agregar_fotos con URLs de adjuntos del chat. El usuario debe confirmar.",
  schema: z.object({
    producto: z.string().trim().min(1).max(100).describe("id, SKU o slug"),
    ...productFieldsArgs,
    agregar_fotos: z.array(imageUrlSchema).max(12).optional(),
    foto_principal: imageUrlSchema.optional().describe("URL (adjunto o ya existente en el producto) que pasa a ser la principal."),
  }),
  payload: z.object({ id: z.string().uuid(), updatedAt: z.string(), form: productFormSchema }),
  prepare: async (a) => {
    const p = await resolveProduct(a.producto);
    if (!p) return { error: `No encontré el producto "${a.producto}".` };
    const before = productToForm(p, await productCollectionIds(p.id));
    const after: ProductForm = { ...before };
    if (a.nombre !== undefined) after.name = a.nombre;
    if (a.tipo !== undefined) after.kind = a.tipo;
    if (a.precio !== undefined) after.price_clp = a.precio;
    if (a.precio_tachado !== undefined) after.compare_price_clp = a.precio_tachado;
    if (a.stock !== undefined) after.stock = a.stock;
    if (a.visible !== undefined) after.active = a.visible;
    if (a.destacado !== undefined) after.featured = a.destacado;
    if (a.descripcion !== undefined) after.description = a.descripcion ?? "";
    if (a.caracteristicas !== undefined) after.features = a.caracteristicas.join("\n");
    if (a.color !== undefined) after.color_label = a.color ?? "";
    if (a.color_hex !== undefined) after.color_hex = a.color_hex ?? "";
    if (a.codigo_modelo !== undefined) after.model_code = a.codigo_modelo ?? "";
    if (a.etiquetas !== undefined) after.tags = a.etiquetas.join(", ");
    let cols: CollectionView[] | null = null;
    if (a.colecciones !== undefined) {
      const r = await collectionIdsBySlug(a.colecciones);
      if (r.missing.length) return { error: `No existen las colecciones: ${r.missing.join(", ")}.` };
      after.collections = r.ids;
      cols = r.cols;
    }
    let photos = [before.image_url, ...before.gallery_images.split("\n")].filter(Boolean);
    if (a.agregar_fotos?.length) photos = [...photos, ...a.agregar_fotos.filter((u) => !photos.includes(u))];
    if (a.foto_principal) photos = [a.foto_principal, ...photos.filter((u) => u !== a.foto_principal)];
    after.image_url = photos[0] ?? "";
    after.gallery_images = photos.slice(1, 41).join("\n");

    const invalid = validateProductForm(after);
    if (invalid) return { error: `Datos inválidos: ${invalid}` };
    cols ??= await adminListCollections();
    const diff = diffProduct(before, after, (id) => cols?.find((c) => c.id === id)?.name ?? id);
    if (diff.kind === "fields" && !diff.rows.length) return { error: "No hay cambios respecto a lo actual." };
    const preview: PreviewBlock[] = [diff];
    const newPhotos = [...(a.agregar_fotos ?? []), ...(a.foto_principal ? [a.foto_principal] : [])];
    if (newPhotos.length) preview.push({ kind: "images", title: "Fotos nuevas / principal", urls: [...new Set(newPhotos)] });
    return { summary: `Editar "${p.name}" (${p.sku})`, preview, payload: { id: p.id, updatedAt: p.updated_at, form: after } };
  },
  execute: async ({ id, updatedAt, form }) => {
    const cur = await adminGetProduct(id);
    if (!cur) return { ok: false, message: "El producto ya no existe." };
    if (cur.updated_at !== updatedAt) return { ok: false, message: "El producto cambió desde la propuesta. Pide una propuesta nueva." };
    const r = await updateProduct(initialFormState, toFormData({ id, ...formFields(form) }));
    return fromFormState(r, "Producto guardado.");
  },
});

/* -------------------------------- descuentos ------------------------------- */

const promoPayload = z.object({ code: z.string(), discount_pct: z.number().int(), min_subtotal_clp: z.number().int(), max_uses: z.number().int().nullable(), expires_at: z.string().nullable(), active: z.boolean() });
type PromoPayload = z.infer<typeof promoPayload>;

const promoFormData = (p: PromoPayload) => toFormData({ code: p.code, discount_pct: p.discount_pct, min_subtotal_clp: p.min_subtotal_clp, max_uses: p.max_uses, expires_at: p.expires_at, active: p.active });

function validatePromo(p: PromoPayload): string | null {
  const r = promoSchema.safeParse(Object.fromEntries(promoFormData(p)));
  return r.success ? null : r.error.issues.map((i) => `${String(i.path[0] ?? "")}: ${i.message}`).join("; ");
}

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD");
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-CL", { timeZone: "America/Santiago" }) : "Sin vencimiento");
/** "2026-12-31" → fin de ese día en Chile (aprox. UTC-3), para que el código sirva todo el día. */
const endOfDayCl = (d: string) => `${d}T23:59:59-03:00`;

function promoRows(before: PromoPayload | null, after: PromoPayload) {
  const rows: Array<{ label: string; before?: string | null; after: string }> = [];
  const add = (label: string, b: string | undefined, a: string) => {
    if (!before) rows.push({ label, after: a });
    else if (b !== a) rows.push({ label, before: b, after: a });
  };
  add("Código", before?.code, after.code);
  add("Descuento", before ? `${before.discount_pct}%` : undefined, `${after.discount_pct}%`);
  const minimo = (n: number) => (n ? clp(n) : "Sin mínimo");
  add("Compra mínima", before ? minimo(before.min_subtotal_clp) : undefined, minimo(after.min_subtotal_clp));
  add("Usos máximos", before ? String(before.max_uses ?? "Ilimitados") : undefined, String(after.max_uses ?? "Ilimitados"));
  add("Vence", before ? fmtDate(before.expires_at) : undefined, fmtDate(after.expires_at));
  add("Activo", before ? yesNo(before.active) : undefined, yesNo(after.active));
  return rows;
}

async function loadPromo(code: string): Promise<PromoPayload | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("promo_codes").select("*").eq("code", code.trim().toUpperCase()).maybeSingle();
  return data ? { code: data.code, discount_pct: data.discount_pct, min_subtotal_clp: data.min_subtotal_clp, max_uses: data.max_uses, expires_at: data.expires_at, active: data.active } : null;
}

const promoExec = async (p: PromoPayload, done: string): Promise<ExecResult> => {
  const invalid = validatePromo(p);
  if (invalid) return { ok: false, message: `Datos inválidos: ${invalid}` };
  return fromFormState(await savePromo(initialFormState, promoFormData(p)), done);
};

const codeArg = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "3 a 20 letras o números, sin espacios");

const crearDescuento = defineWrite({
  name: "crear_descuento",
  description: "PROPONE crear un código de descuento (% sobre el subtotal). El usuario debe confirmar.",
  schema: z.object({
    codigo: codeArg,
    porcentaje: z.number().int().min(1).max(90),
    compra_minima: z.number().int().min(0).max(9_999_999).optional().describe("CLP"),
    usos_maximos: z.number().int().min(1).max(1_000_000).optional().describe("Omitir = ilimitado"),
    vence: dateOnly.optional().describe("Último día válido, AAAA-MM-DD"),
    activo: z.boolean().optional().describe("Por defecto true"),
  }),
  payload: z.object({ promo: promoPayload }),
  prepare: async (a) => {
    if (await loadPromo(a.codigo)) return { error: `El código ${a.codigo} ya existe. Usa editar_descuento.` };
    const promo: PromoPayload = { code: a.codigo, discount_pct: a.porcentaje, min_subtotal_clp: a.compra_minima ?? 0, max_uses: a.usos_maximos ?? null, expires_at: a.vence ? endOfDayCl(a.vence) : null, active: a.activo ?? true };
    if (promo.expires_at && new Date(promo.expires_at).getTime() < Date.now()) return { error: "La fecha de vencimiento ya pasó." };
    const invalid = validatePromo(promo);
    if (invalid) return { error: `Datos inválidos: ${invalid}` };
    return { summary: `Crear el código ${promo.code} (${promo.discount_pct}%${promo.active ? "" : ", inactivo"})`, preview: [{ kind: "fields", rows: promoRows(null, promo) }], payload: { promo } };
  },
  execute: async ({ promo }) => {
    if (await loadPromo(promo.code)) return { ok: false, message: `El código ${promo.code} ya existe.` };
    return promoExec(promo, `Código ${promo.code} creado.`);
  },
});

const editarDescuento = defineWrite({
  name: "editar_descuento",
  description: "PROPONE cambiar un código de descuento existente (solo lo indicado; activo=true lo reactiva). El usuario debe confirmar.",
  schema: z.object({
    codigo: codeArg,
    porcentaje: z.number().int().min(1).max(90).optional(),
    compra_minima: z.number().int().min(0).max(9_999_999).optional(),
    usos_maximos: z.number().int().min(1).max(1_000_000).nullable().optional().describe("null = ilimitado"),
    vence: dateOnly.nullable().optional().describe("null = sin vencimiento"),
    activo: z.boolean().optional(),
  }),
  payload: z.object({ before: promoPayload, promo: promoPayload }),
  prepare: async (a) => {
    const before = await loadPromo(a.codigo);
    if (!before) return { error: `No existe el código ${a.codigo}.` };
    const promo: PromoPayload = {
      ...before,
      discount_pct: a.porcentaje ?? before.discount_pct,
      min_subtotal_clp: a.compra_minima ?? before.min_subtotal_clp,
      max_uses: a.usos_maximos === undefined ? before.max_uses : a.usos_maximos,
      expires_at: a.vence === undefined ? before.expires_at : a.vence === null ? null : endOfDayCl(a.vence),
      active: a.activo ?? before.active,
    };
    const rows = promoRows(before, promo);
    if (!rows.length) return { error: "No hay cambios." };
    const invalid = validatePromo(promo);
    if (invalid) return { error: `Datos inválidos: ${invalid}` };
    return { summary: `Editar el código ${promo.code}`, preview: [{ kind: "fields", rows }], payload: { before, promo } };
  },
  execute: async ({ before, promo }) => {
    const cur = await loadPromo(promo.code);
    if (!cur) return { ok: false, message: "El código ya no existe." };
    const time = (v: string | null) => (v ? new Date(v).getTime() : null);
    const changed = cur.discount_pct !== before.discount_pct || cur.active !== before.active || cur.max_uses !== before.max_uses || cur.min_subtotal_clp !== before.min_subtotal_clp || time(cur.expires_at) !== time(before.expires_at);
    if (changed) return { ok: false, message: "El código cambió desde la propuesta. Pide una propuesta nueva." };
    return promoExec(promo, `Código ${promo.code} actualizado.`);
  },
});

/* --------------------------- promociones automáticas --------------------------- */

const promotionPayload = z.object({
  id: z.string().uuid(),
  name: z.string(),
  label: z.string(),
  type: z.enum(["buy_x_get_y", "percent_collection"]),
  buy_qty: z.number().int(),
  free_qty: z.number().int(),
  percent: z.number().int().nullable(),
  active: z.boolean(),
  starts_at: z.string(),
  ends_at: z.string().nullable(),
  applies_to: z.enum(["all", "collections", "kinds"]),
  collection_ids: z.array(z.string()),
  kinds: z.array(z.enum(["sol", "optico", "lectura"])),
  combinable_with_codes: z.boolean(),
  priority: z.number().int(),
  updated_at: z.string(),
});
type PromotionPayload = z.infer<typeof promotionPayload>;

const toPromotionPayload = (p: PromotionRow): PromotionPayload => ({
  id: p.id, name: p.name, label: p.label, type: p.type, buy_qty: p.buy_qty, free_qty: p.free_qty, percent: p.percent, active: p.active,
  starts_at: p.starts_at, ends_at: p.ends_at, applies_to: p.applies_to, collection_ids: p.collection_ids, kinds: p.kinds,
  combinable_with_codes: p.combinable_with_codes, priority: p.priority, updated_at: p.updated_at,
});

async function loadPromotion(ref: string): Promise<PromotionRow | null | "ambiguous"> {
  const supabase = await createClient();
  const r = ref.trim();
  if (z.string().uuid().safeParse(r).success) {
    const { data } = await supabase.from("promotions").select("*").eq("id", r).maybeSingle();
    return data;
  }
  const { data } = await supabase.from("promotions").select("*").or(`name.ilike.${r.replace(/[%,()*]/g, "")},label.ilike.${r.replace(/[%,()*]/g, "")}`);
  if (!data?.length) return null;
  return data.length > 1 ? "ambiguous" : data[0];
}

const promotionFormData = (p: PromotionPayload) =>
  toFormData({
    id: p.id, name: p.name, label: p.label, type: p.type, buy_qty: p.buy_qty, free_qty: p.free_qty, percent: p.percent,
    starts_at: isoToChileLocal(p.starts_at), ends_at: p.ends_at ? isoToChileLocal(p.ends_at) : null, applies_to: p.applies_to,
    collection_ids: p.collection_ids, kinds: p.kinds, combinable_with_codes: p.combinable_with_codes, priority: p.priority, active: p.active,
  });

const fmtCl = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" }) : "Sin término");
/** "2026-12-31" → fin de ese día en Chile; "2026-12-31T20:00" → esa hora de Chile. */
const clDateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, "AAAA-MM-DD o AAAA-MM-DDTHH:MM (hora Chile)");
const clToIso = (v: string, endOfDay: boolean) => chileLocalToIso(v.includes("T") ? v : `${v}T${endOfDay ? "23:59:59" : "00:00"}`);

function promotionRows(b: PromotionPayload, a: PromotionPayload) {
  const rows: Array<{ label: string; before?: string | null; after: string }> = [];
  const add = (label: string, x: string, y: string) => { if (x !== y) rows.push({ label, before: x, after: y }); };
  add("Nombre", b.name, a.name);
  add("Etiqueta", b.label, a.label);
  const regla = (p: PromotionPayload) => (p.type === "buy_x_get_y" ? `Lleva ${p.buy_qty}, ${p.free_qty} gratis` : `${p.percent ?? 0}%`);
  add("Regla", regla(b), regla(a));
  add("Comienza", fmtCl(b.starts_at), fmtCl(a.starts_at));
  add("Termina", fmtCl(b.ends_at), fmtCl(a.ends_at));
  add("Se suma a códigos", yesNo(b.combinable_with_codes), yesNo(a.combinable_with_codes));
  add("Prioridad", String(b.priority), String(a.priority));
  add("Activa", yesNo(b.active), yesNo(a.active));
  return rows;
}

const editarPromocion = defineWrite({
  name: "editar_promocion",
  description: "PROPONE cambiar una promoción automática existente (p. ej. el 2x1): activarla/desactivarla, fechas (hora Chile), si se suma a códigos, etiqueta, nombre, prioridad o la regla (lleva/gratis o %). Usa ver_promociones para el id. El usuario debe confirmar.",
  schema: z.object({
    promocion: z.string().trim().min(1).max(100).describe("id, nombre o etiqueta (p. ej. 2x1)"),
    activa: z.boolean().optional(),
    comienza: clDateArg.optional(),
    termina: clDateArg.nullable().optional().describe("null = sin término; solo fecha = hasta las 23:59:59 de ese día"),
    combinable_con_codigos: z.boolean().optional(),
    nombre: z.string().trim().min(2).max(80).optional(),
    etiqueta: z.string().trim().min(1).max(40).optional(),
    prioridad: z.number().int().min(-100).max(100).optional(),
    lleva: z.number().int().min(2).max(10).optional(),
    gratis: z.number().int().min(1).max(9).optional(),
    porcentaje: z.number().int().min(1).max(90).optional(),
  }),
  payload: z.object({ before: promotionPayload, after: promotionPayload }),
  prepare: async (a) => {
    const found = await loadPromotion(a.promocion);
    if (found === "ambiguous") return { error: `Hay varias promociones que coinciden con "${a.promocion}". Usa el id (ver_promociones).` };
    if (!found) return { error: `No encontré la promoción "${a.promocion}". Revisa ver_promociones.` };
    const before = toPromotionPayload(found);
    const starts = a.comienza ? clToIso(a.comienza, false) : before.starts_at;
    const ends = a.termina === undefined ? before.ends_at : a.termina === null ? null : clToIso(a.termina, true);
    if (!starts || (a.termina && !ends)) return { error: "Fecha inválida." };
    const after: PromotionPayload = {
      ...before,
      name: a.nombre ?? before.name,
      label: a.etiqueta ?? before.label,
      active: a.activa ?? before.active,
      starts_at: starts,
      ends_at: ends,
      combinable_with_codes: a.combinable_con_codigos ?? before.combinable_with_codes,
      priority: a.prioridad ?? before.priority,
      buy_qty: a.lleva ?? before.buy_qty,
      free_qty: a.gratis ?? before.free_qty,
      percent: a.porcentaje ?? before.percent,
    };
    if (after.ends_at && Date.parse(after.ends_at) <= Date.parse(after.starts_at)) return { error: "La fecha de término debe ser posterior al inicio." };
    if (after.type === "buy_x_get_y" && after.free_qty >= after.buy_qty) return { error: "Las unidades gratis deben ser menos que las que se llevan." };
    const rows = promotionRows(before, after);
    if (!rows.length) return { error: "No hay cambios." };
    return { summary: `Editar la promoción ${after.label} (${after.name})`, preview: [{ kind: "fields", rows }], payload: { before, after } };
  },
  execute: async ({ before, after }) => {
    const cur = await loadPromotion(before.id);
    if (!cur || cur === "ambiguous") return { ok: false, message: "La promoción ya no existe." };
    if (cur.updated_at !== before.updated_at) return { ok: false, message: "La promoción cambió desde la propuesta. Pide una propuesta nueva." };
    return fromFormState(await savePromotion(initialFormState, promotionFormData(after)), `Promoción ${after.label} actualizada.`);
  },
});

const desactivarDescuento = defineWrite({
  name: "desactivar_descuento",
  description: "PROPONE desactivar un código de descuento (no se borra). El usuario debe confirmar.",
  schema: z.object({ codigo: codeArg }),
  payload: z.object({ promo: promoPayload }),
  prepare: async ({ codigo }) => {
    const before = await loadPromo(codigo);
    if (!before) return { error: `No existe el código ${codigo}.` };
    if (!before.active) return { error: `El código ${codigo} ya está inactivo.` };
    const promo = { ...before, active: false };
    return { summary: `Desactivar el código ${codigo}`, preview: [{ kind: "fields", rows: promoRows(before, promo) }], payload: { promo } };
  },
  execute: async ({ promo }) => {
    const cur = await loadPromo(promo.code);
    if (!cur) return { ok: false, message: "El código ya no existe." };
    return promoExec({ ...cur, active: false }, `Código ${promo.code} desactivado.`);
  },
});

/* ----------------------------- ajustes / banners ----------------------------- */

const settingsFormData = (s: { shipping_clp: number; free_shipping_min_clp: number; whatsapp: string | null; announcement: string[] }) =>
  toFormData({ shipping_clp: s.shipping_clp, free_shipping_min_clp: s.free_shipping_min_clp, whatsapp: s.whatsapp ?? "", announcement: s.announcement.join("\n") });

const cambiarAnuncios = defineWrite({
  name: "cambiar_anuncios",
  description: "PROPONE reemplazar las frases de la barra de anuncios superior del sitio (máx. 6, una por elemento). El usuario debe confirmar.",
  schema: z.object({ anuncios: z.array(z.string().trim().min(1).max(140).refine((v) => !/[\r\n]/.test(v), "Una sola línea")).min(1).max(6) }),
  payload: z.object({ before: z.array(z.string()), anuncios: z.array(z.string()).min(1).max(6) }),
  prepare: async ({ anuncios }) => {
    const s = await getSettings();
    if (JSON.stringify(s.announcement) === JSON.stringify(anuncios)) return { error: "La barra ya tiene esas frases." };
    return {
      summary: `Cambiar la barra de anuncios (${anuncios.length} frase(s))`,
      preview: [
        { kind: "table", title: "Antes", columns: ["#", "Frase"], rows: s.announcement.map((t, i) => [String(i + 1), t]) },
        { kind: "table", title: "Después", columns: ["#", "Frase"], rows: anuncios.map((t, i) => [String(i + 1), t]) },
      ],
      payload: { before: s.announcement, anuncios },
    };
  },
  execute: async ({ anuncios }) => {
    const s = await getSettings();
    return fromFormState(await saveSettings(initialFormState, settingsFormData({ ...s, announcement: anuncios })), "Barra de anuncios actualizada.");
  },
});

const cambiarEnvio = defineWrite({
  name: "cambiar_envio",
  description: "PROPONE cambiar el costo de despacho y/o el monto para envío gratis (CLP). El usuario debe confirmar.",
  schema: z
    .object({ costo_envio: z.number().int().min(0).max(999_999).optional(), envio_gratis_desde: z.number().int().min(0).max(9_999_999).optional() })
    .refine((d) => d.costo_envio !== undefined || d.envio_gratis_desde !== undefined, { message: "Indica al menos un valor." }),
  payload: z.object({ shipping_clp: z.number().int().min(0).max(999_999), free_shipping_min_clp: z.number().int().min(0).max(9_999_999) }),
  prepare: async (a) => {
    const s = await getSettings();
    const next = { shipping_clp: a.costo_envio ?? s.shipping_clp, free_shipping_min_clp: a.envio_gratis_desde ?? s.free_shipping_min_clp };
    const rows = [
      ...(next.shipping_clp !== s.shipping_clp ? [{ label: "Costo de despacho", before: clp(s.shipping_clp), after: clp(next.shipping_clp) }] : []),
      ...(next.free_shipping_min_clp !== s.free_shipping_min_clp ? [{ label: "Envío gratis desde", before: clp(s.free_shipping_min_clp), after: clp(next.free_shipping_min_clp) }] : []),
    ];
    if (!rows.length) return { error: "No hay cambios." };
    return { summary: "Cambiar los costos de envío", preview: [{ kind: "fields", rows }, { kind: "note", tone: "info", text: "Los textos del sitio que mencionan el envío gratis se actualizan solos; revisa la barra de anuncios si lo nombra." }], payload: next };
  },
  execute: async (p) => {
    const s = await getSettings();
    return fromFormState(await saveSettings(initialFormState, settingsFormData({ ...s, ...p })), "Envío actualizado.");
  },
});

const collectionPayload = z.object({ id: z.string().uuid(), slug: z.string(), name: z.string(), tagline: z.string(), description: z.string(), image_url: z.string(), badge: z.string(), sort: z.number().int(), active: z.boolean(), updatedAt: z.string() });

const cambiarBanner = defineWrite({
  name: "cambiar_banner",
  description:
    "PROPONE cambiar una tarjeta/banner de colección de la portada: imagen (adjunto del chat), nombre, subtítulo, etiqueta (p. ej. '40% OFF'), descripción, orden o visible. La foto y textos del hero y el banner de temporada se cambian con editar_seccion. El usuario debe confirmar.",
  schema: z.object({
    coleccion: z.string().trim().min(1).max(64).describe("slug o id de la colección"),
    imagen: imageUrlSchema.optional(),
    nombre: z.string().trim().min(1).max(80).optional(),
    subtitulo: z.string().trim().max(120).nullable().optional(),
    etiqueta: z.string().trim().max(30).nullable().optional(),
    descripcion: z.string().trim().max(600).nullable().optional(),
    orden: z.number().int().min(0).max(999).optional(),
    visible: z.boolean().optional(),
  }),
  payload: collectionPayload,
  prepare: async (a) => {
    const cols = await adminListCollections();
    const c = cols.find((x) => x.slug === a.coleccion.toLowerCase() || x.id === a.coleccion);
    if (!c) return { error: `No existe la colección "${a.coleccion}". Colecciones: ${cols.map((x) => x.slug).join(", ")}.` };
    const next = {
      id: c.id,
      slug: c.slug,
      name: a.nombre ?? c.name,
      tagline: a.subtitulo === undefined ? (c.tagline ?? "") : (a.subtitulo ?? ""),
      description: a.descripcion === undefined ? (c.description ?? "") : (a.descripcion ?? ""),
      image_url: a.imagen ?? c.image_url ?? "",
      badge: a.etiqueta === undefined ? (c.badge ?? "") : (a.etiqueta ?? ""),
      sort: a.orden ?? c.sort,
      active: a.visible ?? c.active,
      updatedAt: c.updated_at,
    };
    const rows: Array<{ label: string; before?: string | null; after: string }> = [];
    const add = (label: string, b: string, n: string) => b !== n && rows.push({ label, before: b || "—", after: n || "—" });
    add("Nombre", c.name, next.name);
    add("Subtítulo", c.tagline ?? "", next.tagline);
    add("Etiqueta", c.badge ?? "", next.badge);
    add("Descripción", c.description ?? "", next.description);
    add("Imagen", c.image_url ?? "", next.image_url);
    add("Orden", String(c.sort), String(next.sort));
    add("Visible", yesNo(c.active), yesNo(next.active));
    if (!rows.length) return { error: "No hay cambios." };
    const preview: PreviewBlock[] = [{ kind: "fields", rows }];
    if (a.imagen) preview.push({ kind: "images", title: "Imagen nueva", urls: [a.imagen] });
    if (c.slug === "oferta" && a.etiqueta !== undefined) preview.push({ kind: "note", tone: "info", text: "La etiqueta de 'oferta' también aparece en el hero de la portada." });
    return { summary: `Cambiar el banner de la colección "${c.name}"`, preview, payload: next };
  },
  execute: async (p) => {
    const cols = await adminListCollections();
    const cur = cols.find((c) => c.id === p.id);
    if (!cur) return { ok: false, message: "La colección ya no existe." };
    if (cur.updated_at !== p.updatedAt) return { ok: false, message: "La colección cambió desde la propuesta. Pide una propuesta nueva." };
    const fd = toFormData({ id: p.id, slug: p.slug, name: p.name, tagline: p.tagline, description: p.description, image_url: p.image_url, badge: p.badge, sort: p.sort, active: p.active });
    return fromFormState(await saveCollection(initialFormState, fd), "Banner actualizado.");
  },
});

/* --------------------------------- pedidos --------------------------------- */

const statusEnum = z.enum(ORDER_STATUSES as [OrderStatus, ...OrderStatus[]]);

const cambiarEstadoPedido = defineWrite({
  name: "cambiar_estado_pedido",
  description:
    "PROPONE cambiar el estado de un pedido según las reglas del panel (pending→paid/cancelled, paid→preparing/cancelled, preparing→shipped/cancelled, shipped→delivered). Envía el correo de ese estado al cliente. Marcar 'paid' a mano: solo superadmin y con nota. El usuario debe confirmar.",
  schema: z.object({
    pedido: z.string().trim().min(1).max(40).describe("id o número"),
    estado: statusEnum,
    seguimiento: z.string().trim().max(120).optional().describe("N° de seguimiento (para 'shipped')."),
    nota: z.string().trim().max(500).optional().describe("Nota interna (obligatoria ≥ 8 caracteres para marcar pagado)."),
  }),
  payload: z.object({ id: z.string().uuid(), number: z.number().int(), from: statusEnum, to: statusEnum, admin_notes: z.string().nullable(), tracking: z.string().nullable() }),
  prepare: async (a, { me }) => {
    const id = await resolveOrderId(a.pedido);
    const d = id ? await getOrderAdmin(id) : null;
    if (!d) return { error: `No encontré el pedido "${a.pedido}".` };
    const o = d.order;
    if (o.status === a.estado) return { error: `El pedido #${o.number} ya está ${ORDER_STATUS_LABEL[o.status].label}.` };
    if (!ORDER_TRANSITIONS[o.status].includes(a.estado)) return { error: `No se puede pasar de ${ORDER_STATUS_LABEL[o.status].label} a ${ORDER_STATUS_LABEL[a.estado].label}. Permitidos: ${ORDER_TRANSITIONS[o.status].map((s) => ORDER_STATUS_LABEL[s].label).join(", ") || "ninguno"}.` };
    if (a.estado === "paid") {
      if (me.role !== "superadmin") return { error: "Solo un superadmin puede marcar un pedido como pagado a mano." };
      if (!a.nota || a.nota.length < 8) return { error: "Para marcarlo pagado escribe una nota indicando cómo se verificó el pago." };
    }
    const mail = await getMailSettings();
    const kind = a.estado as OrderMailKind;
    const tracking = a.seguimiento ?? o.tracking;
    const preview: PreviewBlock[] = [
      {
        kind: "fields",
        rows: [
          { label: "Pedido", after: `#${o.number} · ${o.guest_name} · ${clp(o.total_clp)}` },
          { label: "Estado", before: ORDER_STATUS_LABEL[o.status].label, after: ORDER_STATUS_LABEL[a.estado].label },
          ...(a.seguimiento ? [{ label: "Seguimiento", before: o.tracking ?? "—", after: a.seguimiento }] : []),
          ...(a.nota ? [{ label: "Nota interna", before: o.admin_notes ?? "—", after: a.nota }] : []),
        ],
      },
      { kind: "note", tone: mail.enabled[kind] ? "info" : "warn", text: mail.enabled[kind] ? `Se enviará el correo "${MAIL_TEMPLATE_INFO[kind].label}" a ${o.guest_email}.` : `La plantilla "${MAIL_TEMPLATE_INFO[kind].label}" está desactivada: no se enviará correo.` },
    ];
    if (a.estado === "cancelled") preview.push({ kind: "note", tone: "warn", text: "Al cancelar se devuelve el stock reservado. No se puede deshacer." });
    if (a.estado === "shipped" && !tracking) preview.push({ kind: "note", tone: "warn", text: "Sin N° de seguimiento: el correo de envío irá sin él." });
    return { summary: `Pedido #${o.number}: ${ORDER_STATUS_LABEL[o.status].label} → ${ORDER_STATUS_LABEL[a.estado].label}`, preview, payload: { id: o.id, number: o.number, from: o.status, to: a.estado, admin_notes: a.nota ?? o.admin_notes, tracking: tracking ?? null } };
  },
  execute: async (p) => {
    const d = await getOrderAdmin(p.id);
    if (!d) return { ok: false, message: "Pedido no encontrado." };
    if (d.order.status !== p.from) return { ok: false, message: `El pedido cambió a ${ORDER_STATUS_LABEL[d.order.status].label} desde la propuesta.` };
    const r = await adminUpdateOrder(initialFormState, toFormData({ id: p.id, status: p.to, admin_notes: p.admin_notes ?? "", tracking: p.tracking ?? "" }));
    return fromFormState(r, `Pedido #${p.number} actualizado.`);
  },
});

/* --------------------------------- correos --------------------------------- */

const orderKindEnum = z.enum(ORDER_MAIL_KINDS as [OrderMailKind, ...OrderMailKind[]]);
const templateEnum = z.enum(MAIL_TEMPLATE_KEYS as [MailTemplateKey, ...MailTemplateKey[]]);
const emailArg = z.string().trim().toLowerCase().email().max(254);

const enviarCorreoPedido = defineWrite({
  name: "enviar_correo_pedido",
  description: "PROPONE reenviar al cliente de un pedido una plantilla de correo de pedido (received, paid, preparing, shipped, delivered, cancelled). El usuario debe confirmar.",
  schema: z.object({ pedido: z.string().trim().min(1).max(40).describe("id o número"), plantilla: orderKindEnum }),
  payload: z.object({ id: z.string().uuid(), number: z.number().int(), kind: orderKindEnum }),
  prepare: async ({ pedido, plantilla }) => {
    const id = await resolveOrderId(pedido);
    const d = id ? await getOrderAdmin(id) : null;
    if (!d) return { error: `No encontré el pedido "${pedido}".` };
    const s = await getMailSettings();
    if (!s.enabled[plantilla]) return { error: `La plantilla "${MAIL_TEMPLATE_INFO[plantilla].label}" está desactivada. Actívala primero.` };
    const o = d.order;
    const warn: PreviewBlock[] = plantilla !== o.status && !(plantilla === "received" && o.status === "pending") ? [{ kind: "note", tone: "warn", text: `Ojo: el pedido está "${ORDER_STATUS_LABEL[o.status].label}" y vas a enviar "${MAIL_TEMPLATE_INFO[plantilla].label}".` }] : [];
    return {
      summary: `Reenviar "${MAIL_TEMPLATE_INFO[plantilla].label}" del pedido #${o.number} a ${maskEmail(o.guest_email)}`,
      preview: [{ kind: "fields", rows: [{ label: "Pedido", after: `#${o.number} · ${o.guest_name}` }, { label: "Para", after: o.guest_email }, { label: "Plantilla", after: MAIL_TEMPLATE_INFO[plantilla].label }] }, ...warn],
      payload: { id: o.id, number: o.number, kind: plantilla },
    };
  },
  execute: async (p, { me }) => {
    if (!(await rateAllow(`mailresend:${me.id}`, 5, 10, 60))) return { ok: false, message: "Demasiados reenvíos seguidos. Espera unos minutos." };
    const r = await resendOrderMail(p.id, p.kind);
    return { ok: r.status === "sent", message: r.message };
  },
});

const enviarCorreoPrueba = defineWrite({
  name: "enviar_correo_prueba",
  description: "PROPONE enviar una plantilla con datos de ejemplo (y los textos guardados) a una dirección que indique el usuario. El usuario debe confirmar.",
  schema: z.object({ plantilla: templateEnum, para: emailArg }),
  payload: z.object({ key: templateEnum, to: emailArg }),
  prepare: async ({ plantilla, para }) => ({
    summary: `Enviar prueba de "${MAIL_TEMPLATE_INFO[plantilla].label}" a ${para}`,
    preview: [{ kind: "fields", rows: [{ label: "Plantilla", after: MAIL_TEMPLATE_INFO[plantilla].label }, { label: "Para", after: para }, { label: "Datos", after: "De ejemplo (no es un pedido real)" }] }],
    payload: { key: plantilla, to: para },
  }),
  execute: async ({ key, to }) => {
    const s = await getMailSettings();
    const o = s.overrides[key] ?? {};
    const r = await sendMailTest(initialFormState, toFormData({ key, test_to: to, subject: o.subject ?? "", heading: o.heading ?? "", intro: o.intro ?? "" }));
    return fromFormState(r, `Prueba enviada a ${to}.`);
  },
});

const editarPlantillaCorreo = defineWrite({
  name: "editar_plantilla_correo",
  description: "PROPONE cambiar el asunto, título o introducción de una plantilla de correo. En el asunto puedes usar {numero} y {nombre}. El usuario debe confirmar.",
  schema: z
    .object({
      plantilla: templateEnum,
      asunto: z.string().trim().max(200).refine((v) => !/[\r\n]/.test(v), "Una sola línea").optional(),
      titulo: z.string().trim().max(200).optional(),
      introduccion: z.string().trim().max(2000).optional(),
    })
    .refine((d) => d.asunto !== undefined || d.titulo !== undefined || d.introduccion !== undefined, { message: "Indica al menos un texto." }),
  payload: z.object({ key: templateEnum, subject: z.string(), heading: z.string(), intro: z.string() }),
  prepare: async (a) => {
    const s = await getMailSettings();
    const def = defaultTemplateCopy[a.plantilla];
    const cur = { subject: s.overrides[a.plantilla]?.subject ?? def.subject, heading: s.overrides[a.plantilla]?.heading ?? def.heading, intro: s.overrides[a.plantilla]?.intro ?? def.intro };
    const next = { subject: a.asunto || cur.subject, heading: a.titulo || cur.heading, intro: a.introduccion || cur.intro };
    const rows = [
      ...(next.subject !== cur.subject ? [{ label: "Asunto", before: cur.subject, after: next.subject }] : []),
      ...(next.heading !== cur.heading ? [{ label: "Título", before: cur.heading, after: next.heading }] : []),
      ...(next.intro !== cur.intro ? [{ label: "Introducción", before: cur.intro, after: next.intro }] : []),
    ];
    if (!rows.length) return { error: "No hay cambios." };
    return { summary: `Editar textos de la plantilla "${MAIL_TEMPLATE_INFO[a.plantilla].label}"`, preview: [{ kind: "fields", rows }], payload: { key: a.plantilla, ...next } };
  },
  execute: async (p) => fromFormState(await saveMailTemplate(initialFormState, toFormData(p)), "Plantilla guardada."),
});

const activarPlantillaCorreo = defineWrite({
  name: "activar_plantilla_correo",
  description: "PROPONE activar o desactivar el envío automático de una plantilla de correo. El usuario debe confirmar.",
  schema: z.object({ plantilla: templateEnum, activa: z.boolean() }),
  payload: z.object({ key: templateEnum, enabled: z.boolean() }),
  prepare: async ({ plantilla, activa }) => {
    const s = await getMailSettings();
    if (s.enabled[plantilla] === activa) return { error: `La plantilla ya está ${activa ? "activa" : "desactivada"}.` };
    return {
      summary: `${activa ? "Activar" : "Desactivar"} la plantilla "${MAIL_TEMPLATE_INFO[plantilla].label}"`,
      preview: [
        { kind: "fields", rows: [{ label: MAIL_TEMPLATE_INFO[plantilla].label, before: activa ? "Desactivada" : "Activa", after: activa ? "Activa" : "Desactivada" }] },
        ...(!activa ? [{ kind: "note" as const, tone: "warn" as const, text: `Dejará de enviarse: ${MAIL_TEMPLATE_INFO[plantilla].when}` }] : []),
      ],
      payload: { key: plantilla, enabled: activa },
    };
  },
  execute: async ({ key, enabled }) => fromFormState(await toggleMailTemplate(key, enabled), enabled ? "Plantilla activada." : "Plantilla desactivada."),
});

/* --------------------------- opciones (Aumento) ---------------------------- */

const aplicarOpciones = defineWrite({
  name: "aplicar_opciones",
  description:
    "PROPONE aplicar (o quitar) un preset de opciones de producto, p. ej. 'Aumento' (Neutros, +0.50 … +3.00) con el texto de 'Características de los cristales', a una lista de productos o a un filtro (colección/tipo, máx. 200). Presets disponibles: aumento-lectura. El usuario debe confirmar.",
  schema: z
    .object({
      preset: z.string().trim().min(1).max(64).optional().describe("Slug del preset. Por defecto: aumento-lectura."),
      productos: refsSchema.optional().describe("ids, SKUs o slugs"),
      filtro: productFilterSchema.optional().describe("Alternativa a la lista, p. ej. { coleccion: 'filtro-azul' }."),
      accion: z.enum(["aplicar", "quitar"]).optional().describe("Por defecto: aplicar."),
    })
    .refine((d) => d.productos?.length || d.filtro, { message: "Indica productos o un filtro." }),
  payload: z.object({ presetId: z.string().uuid(), mode: z.enum(["aplicar", "quitar"]), ids: z.array(z.string().uuid()).min(1).max(MAX_BULK), slugs: z.array(z.string()) }),
  prepare: async (a) => {
    const supabase = await createClient();
    const slug = (a.preset ?? "aumento-lectura").toLowerCase();
    const { data: preset } = await supabase.from("option_presets").select("id, name, options").eq("slug", slug).maybeSingle();
    if (!preset) return { error: `No existe el preset "${slug}".` };
    const mode = a.accion ?? "aplicar";
    const { items, total, missing } = await findProducts({ refs: a.productos, filter: a.filtro, limit: MAX_BULK + 1 });
    if (missing.length) return { error: `No encontré: ${missing.slice(0, 10).join(", ")}.` };
    if (total > MAX_BULK) return { error: `Son ${total} productos; el máximo por acción es ${MAX_BULK}. Acota el filtro.` };
    const { data: rows } = await supabase.from("products").select("id, sku, slug, name, options, option_preset_id").in("id", items.map((p) => p.id));
    const changed = (rows ?? []).filter((p) => (mode === "aplicar" ? p.option_preset_id !== preset.id || p.options.length === 0 : p.options.length > 0));
    if (!changed.length) return { error: "No hay cambios: ya están así." };
    const values = preset.options.map((o) => `${o.name}: ${o.values.map((v) => v.label).join(", ")}`).join(" · ");
    return {
      summary: mode === "aplicar" ? `Aplicar "${preset.name}" a ${changed.length} producto(s)` : `Quitar las opciones de ${changed.length} producto(s)`,
      preview: [
        { kind: "table", title: `${changed.length} producto(s)`, columns: ["SKU", "Producto", "Opciones"], rows: changed.slice(0, SAMPLE_ROWS).map((p) => [p.sku, p.name, `${p.options.map((o) => o.name).join(", ") || "—"} → ${mode === "aplicar" ? preset.options.map((o) => o.name).join(", ") : "—"}`]), total: changed.length },
        ...(mode === "aplicar" ? [{ kind: "note" as const, tone: "info" as const, text: values }] : []),
      ],
      payload: { presetId: preset.id, mode, ids: changed.map((p) => p.id), slugs: changed.map((p) => p.slug) },
    };
  },
  execute: async (p) => {
    const supabase = await createClient();
    const { data: preset } = await supabase.from("option_presets").select("id, options").eq("id", p.presetId).maybeSingle();
    if (!preset) return { ok: false, message: "El preset ya no existe." };
    try {
      const n = await applyPreset(supabase, preset, p.ids, p.mode);
      revalidateCatalog(p.slugs);
      return { ok: n > 0, message: `${n} producto(s) actualizados.`, details: { actualizados: n } };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "No se pudo aplicar." };
    }
  },
});

export const writeTools = [
  actualizarPrecio,
  actualizarStock,
  cambiarVisibilidad,
  aplicarOpciones,
  crearProducto,
  editarProducto,
  crearDescuento,
  editarDescuento,
  desactivarDescuento,
  editarPromocion,
  cambiarAnuncios,
  cambiarEnvio,
  cambiarBanner,
  cambiarEstadoPedido,
  enviarCorreoPedido,
  enviarCorreoPrueba,
  editarPlantillaCorreo,
  activarPlantillaCorreo,
];

/** Para el system prompt y validaciones de URL. */
export const productStorageBase = () => `${publicEnv.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/productos/`;
