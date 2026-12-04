import "server-only";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { formatCLP } from "@/lib/format";
import { publicEnv } from "@/lib/env";
import { PRODUCT_COLS } from "@/features/catalog/queries";
import type { ProductKind, ProductRow } from "@/lib/supabase/database.types";

export const clp = (n: number | null | undefined) => (n === null || n === undefined ? "—" : formatCLP(n));

export const KIND_LABEL: Record<ProductKind, string> = { sol: "Sol", optico: "Óptico", lectura: "Lectura" };

/** Oculta parte del correo antes de mandarlo al modelo (dato personal que no necesita). */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return "";
  const [user, domain] = email.split("@");
  if (!domain) return "***";
  return `${user.slice(0, 2)}***@${domain}`;
}

/** Recorta el texto de una herramienta para no inflar el contexto del modelo. */
export function clip(s: string | null | undefined, n = 280): string | null {
  if (!s) return null;
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/** Solo fotos subidas al bucket de productos o assets locales del sitio (nada de URLs externas). */
export function isAllowedImageUrl(url: string): boolean {
  const base = `${publicEnv.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/productos/`;
  if (url.startsWith(base)) return /^[\w\-./]+$/.test(url.slice(base.length)) && !url.includes("..");
  return /^\/assets\/[\w\-./]+\.(jpg|jpeg|png|webp)$/i.test(url) && !url.includes("..");
}
export const imageUrlSchema = z.string().trim().max(600).refine(isAllowedImageUrl, "Usa una foto adjunta en el chat (o una ruta /assets/…).");

/** Revalida lo mismo que las acciones del catálogo. */
export function revalidateCatalog(slugs: string[] = []) {
  revalidatePath("/");
  revalidatePath("/coleccion");
  revalidatePath("/admin/productos");
  for (const s of slugs.slice(0, 50)) revalidatePath(`/lentes/${s}`);
}

export const PRODUCT_LIST_COLS = "id, sku, slug, name, kind, price_clp, compare_price_clp, stock, active, featured, color_label, updated_at" as const;
export type ProductListItem = Pick<ProductRow, "id" | "sku" | "slug" | "name" | "kind" | "price_clp" | "compare_price_clp" | "stock" | "active" | "featured" | "color_label" | "updated_at">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (s: string) => s.replace(/[%,()*]/g, "").trim();

/** Busca un producto por id, SKU o slug (con la sesión del admin: respeta RLS). */
export async function resolveProduct(ref: string): Promise<ProductRow | null> {
  const supabase = await createClient();
  const r = ref.trim();
  if (UUID.test(r)) return (await supabase.from("products").select(PRODUCT_COLS).eq("id", r).maybeSingle()).data;
  const bySku = (await supabase.from("products").select(PRODUCT_COLS).eq("sku", r.toUpperCase()).maybeSingle()).data;
  if (bySku) return bySku;
  return (await supabase.from("products").select(PRODUCT_COLS).eq("slug", r.toLowerCase()).maybeSingle()).data;
}

export const productFilterSchema = z
  .object({
    texto: z.string().trim().max(80).optional().describe("Parte del nombre o del SKU."),
    tipo: z.enum(["sol", "optico", "lectura"]).optional(),
    coleccion: z.string().trim().max(64).optional().describe("Slug de la colección (ver listar_colecciones)."),
    visibilidad: z.enum(["todos", "visibles", "ocultos"]).optional().describe("Por defecto: todos."),
    stock_maximo: z.number().int().min(0).optional().describe("Solo productos con stock menor o igual."),
    en_oferta: z.boolean().optional().describe("true: solo con precio tachado (oferta)."),
  })
  .strict();
export type ProductFilter = z.infer<typeof productFilterSchema>;

/**
 * Productos que cumplen un filtro y/o una lista explícita (id, SKU o slug), con la sesión del admin.
 * Devuelve hasta `limit` (+1 para saber si hay más) y los refs que no se encontraron.
 */
export async function findProducts(opts: { refs?: string[]; filter?: ProductFilter; limit: number }): Promise<{ items: ProductListItem[]; total: number; missing: string[] }> {
  const supabase = await createClient();
  const missing: string[] = [];
  let ids: string[] | null = null;

  if (opts.refs?.length) {
    const found = new Map<string, string>();
    const refs = [...new Set(opts.refs.map((r) => r.trim()).filter(Boolean))];
    const uuids = refs.filter((r) => UUID.test(r));
    const others = refs.filter((r) => !UUID.test(r));
    if (uuids.length) for (const p of (await supabase.from("products").select("id").in("id", uuids)).data ?? []) found.set(p.id, p.id);
    if (others.length) {
      const { data: bySku } = await supabase.from("products").select("id, sku").in("sku", others.map((s) => s.toUpperCase()));
      const { data: bySlug } = await supabase.from("products").select("id, slug").in("slug", others.map((s) => s.toLowerCase()));
      for (const p of bySku ?? []) found.set(p.sku, p.id);
      for (const p of bySlug ?? []) found.set(p.slug, p.id);
    }
    for (const r of refs) if (!found.has(r) && !found.has(r.toUpperCase()) && !found.has(r.toLowerCase())) missing.push(r);
    ids = [...new Set(found.values())];
    if (!ids.length) return { items: [], total: 0, missing };
  }

  const f = opts.filter ?? {};
  if (f.coleccion) {
    const { data: col } = await supabase.from("collections").select("id").eq("slug", f.coleccion.toLowerCase()).maybeSingle();
    if (!col) return { items: [], total: 0, missing: [...missing, `colección ${f.coleccion}`] };
    const { data: rows } = await supabase.from("product_collections").select("product_id").eq("collection_id", col.id);
    const inCol = new Set((rows ?? []).map((r) => r.product_id));
    ids = ids ? ids.filter((id) => inCol.has(id)) : [...inCol];
    if (!ids.length) return { items: [], total: 0, missing };
  }

  let q = supabase.from("products").select(PRODUCT_LIST_COLS, { count: "exact" });
  if (ids) q = q.in("id", ids);
  if (f.texto && clean(f.texto)) q = q.or(`name.ilike.%${clean(f.texto)}%,sku.ilike.%${clean(f.texto)}%`);
  if (f.tipo) q = q.eq("kind", f.tipo);
  if (f.visibilidad === "visibles") q = q.eq("active", true);
  if (f.visibilidad === "ocultos") q = q.eq("active", false);
  if (f.stock_maximo !== undefined) q = q.lte("stock", f.stock_maximo);
  if (f.en_oferta) q = q.not("compare_price_clp", "is", null);
  const { data, count, error } = await q.order("name").order("id").limit(opts.limit);
  if (error) throw new Error(error.message);
  return { items: data ?? [], total: count ?? data?.length ?? 0, missing };
}

/** Pasa un objeto plano a FormData (así se reutilizan las server actions del panel tal cual). */
export function toFormData(fields: Record<string, string | string[] | boolean | number | null | undefined>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) for (const item of v) fd.append(k, item);
    else if (typeof v === "boolean") {
      if (v) fd.set(k, "on");
    } else fd.set(k, String(v));
  }
  return fd;
}

/** ¿Es el error que lanza redirect() de Next? (createProduct redirige al terminar bien). */
export function isNextRedirect(e: unknown): boolean {
  return typeof e === "object" && e !== null && "digest" in e && typeof (e as { digest: unknown }).digest === "string" && (e as { digest: string }).digest.startsWith("NEXT_REDIRECT");
}
