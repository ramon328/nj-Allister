import "server-only";
import { cache } from "react";
import { createPublicClient, createClient } from "@/lib/supabase/server";
import type { CollectionView, OptionPresetRow, ProductRow, ShopSettingsRow } from "@/lib/supabase/database.types";

export const PRODUCT_COLS = "id, sku, slug, name, model_code, color_label, color_hex, kind, description, features, price_clp, compare_price_clp, image_url, gallery_images, variants, options, lens_info, option_preset_id, stock, active, featured, tags, shopify_id, created_at, updated_at" as const;

export type ProductCard = Pick<ProductRow, "id" | "sku" | "slug" | "name" | "model_code" | "color_label" | "color_hex" | "kind" | "price_clp" | "compare_price_clp" | "image_url" | "gallery_images" | "variants" | "stock" | "featured" | "tags">;
export const CARD_COLS = "id, sku, slug, name, model_code, color_label, color_hex, kind, price_clp, compare_price_clp, image_url, gallery_images, variants, stock, featured, tags" as const;

export const getSettings = cache(async (): Promise<ShopSettingsRow> => {
  const { data } = await createPublicClient().from("shop_settings").select("*").eq("id", 1).maybeSingle();
  return data ?? { id: 1, shipping_clp: 3990, free_shipping_min_clp: 39900, whatsapp: null, announcement: [], updated_at: "" };
});

export const listCollections = cache(async (): Promise<CollectionView[]> => {
  const { data } = await createPublicClient().from("collections_view").select("*").eq("active", true).order("sort");
  return data ?? [];
});

export async function getCollection(slug: string): Promise<CollectionView | null> {
  const { data } = await createPublicClient().from("collections_view").select("*").eq("slug", slug).maybeSingle();
  return data;
}

export type CatalogFilters = {
  q?: string;
  collection?: string;
  kind?: string;
  min?: number;
  max?: number;
  sort?: "nuevo" | "precio-asc" | "precio-desc" | "oferta";
  page?: number;
};
export const PAGE_SIZE = 24;

/** Orden por % de descuento (mayor primero), agotados al final; empate por id para que la paginación sea estable. */
export function sortByDiscount<T extends { id: string; price_clp: number; compare_price_clp: number | null; stock: number }>(items: T[]): T[] {
  const pct = (p: T) => (p.compare_price_clp && p.compare_price_clp > p.price_clp ? (p.compare_price_clp - p.price_clp) / p.compare_price_clp : 0);
  return [...items].sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || pct(b) - pct(a) || a.id.localeCompare(b.id));
}

export async function listProducts(f: CatalogFilters): Promise<{ items: ProductCard[]; total: number }> {
  const supabase = createPublicClient();
  let ids: string[] | null = null;
  const positions = new Map<string, number>();
  if (f.collection) {
    const { data: col } = await supabase.from("collections").select("id").eq("slug", f.collection).maybeSingle();
    if (!col) return { items: [], total: 0 };
    const withPosition = await supabase.from("product_collections").select("product_id, position").eq("collection_id", col.id);
    // Sin la migración 0018 la columna position no existe: se lista igual, sin orden manual.
    const rows = withPosition.error
      ? ((await supabase.from("product_collections").select("product_id").eq("collection_id", col.id)).data ?? []).map((r) => ({ ...r, position: null }))
      : withPosition.data;
    ids = (rows ?? []).map((r) => r.product_id);
    for (const r of rows ?? []) if (r.position !== null) positions.set(r.product_id, r.position);
    if (ids.length === 0) return { items: [], total: 0 };
  }
  let q = supabase.from("products").select(CARD_COLS, { count: "exact" }).eq("active", true);
  if (ids) q = q.in("id", ids);
  if (f.kind && ["sol", "optico", "lectura"].includes(f.kind)) q = q.eq("kind", f.kind as ProductRow["kind"]);
  if (f.q) q = q.or(`name.ilike.%${f.q.replace(/[%,()]/g, "")}%,sku.ilike.%${f.q.replace(/[%,()]/g, "")}%`);
  if (f.min) q = q.gte("price_clp", f.min);
  if (f.max) q = q.lte("price_clp", f.max);
  const page = Math.max(1, f.page ?? 1);
  // Colección con orden manual (0018) y sin orden elegido: el mismo orden que la tienda original,
  // con los agotados al final. Se ordena aquí porque el orden vive en product_collections; una
  // colección tiene a lo más unos cientos de modelos.
  if (positions.size > 0 && !f.sort) {
    const { data, count } = await q.order("id", { ascending: true });
    const rank = (id: string) => positions.get(id) ?? Number.MAX_SAFE_INTEGER;
    const sorted = (data ?? []).sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || rank(a.id) - rank(b.id));
    return { items: sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: count ?? sorted.length };
  }
  // "Mayor descuento" = mayor % de rebaja (no el precio anterior más alto): se ordena aquí, el catálogo cabe en memoria.
  if (f.sort === "oferta") {
    const { data, count } = await q.order("id", { ascending: true });
    const sorted = sortByDiscount(data ?? []);
    return { items: sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: count ?? sorted.length };
  }
  if (f.sort === "precio-asc") q = q.order("price_clp", { ascending: true });
  else if (f.sort === "precio-desc") q = q.order("price_clp", { ascending: false });
  else q = q.order("stock", { ascending: false }).order("featured", { ascending: false }).order("created_at", { ascending: false });
  // Desempate único: sin él, productos con el mismo precio/fecha se repiten o se pierden entre páginas.
  q = q.order("id", { ascending: true });
  q = q.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  const { data, count } = await q;
  return { items: data ?? [], total: count ?? 0 };
}

export const featuredProducts = cache(async (limit = 8): Promise<ProductCard[]> => {
  const { data } = await createPublicClient().from("products").select(CARD_COLS).eq("active", true).gt("stock", 0).eq("featured", true).limit(limit);
  if (data && data.length >= 4) return data;
  const { data: fallback } = await createPublicClient().from("products").select(CARD_COLS).eq("active", true).gt("stock", 0).eq("kind", "sol").order("created_at", { ascending: false }).limit(limit);
  return fallback ?? [];
});

export async function getProduct(slug: string): Promise<ProductRow | null> {
  const { data } = await createPublicClient().from("products").select(PRODUCT_COLS).eq("slug", slug).eq("active", true).maybeSingle();
  return data;
}

/** Otros colores del mismo modelo (mismo model_code), para el selector. */
export async function siblingProducts(p: Pick<ProductRow, "id" | "model_code">): Promise<ProductCard[]> {
  if (!p.model_code) return [];
  const { data } = await createPublicClient().from("products").select(CARD_COLS).eq("active", true).eq("model_code", p.model_code).neq("id", p.id).order("name").limit(12);
  return data ?? [];
}

export async function relatedProducts(p: Pick<ProductRow, "id" | "kind" | "model_code">, limit = 4): Promise<ProductCard[]> {
  let q = createPublicClient().from("products").select(CARD_COLS).eq("active", true).gt("stock", 0).eq("kind", p.kind).neq("id", p.id);
  if (p.model_code) q = q.neq("model_code", p.model_code);
  const { data } = await q.order("featured", { ascending: false }).order("created_at", { ascending: false }).limit(limit);
  return data ?? [];
}

export async function productCollections(productId: string): Promise<string[]> {
  const { data } = await createPublicClient().from("product_collections").select("collection_id").eq("product_id", productId);
  return (data ?? []).map((r) => r.collection_id);
}

/* ----- Admin (con sesión, respeta RLS) ----- */
export async function adminListProducts(opts: { q?: string; kind?: string; inactive?: boolean } = {}): Promise<ProductRow[]> {
  const supabase = await createClient();
  let q = supabase.from("products").select(PRODUCT_COLS).order("updated_at", { ascending: false }).limit(500);
  if (opts.q) q = q.or(`name.ilike.%${opts.q.replace(/[%,()]/g, "")}%,sku.ilike.%${opts.q.replace(/[%,()]/g, "")}%`);
  if (opts.kind) q = q.eq("kind", opts.kind as ProductRow["kind"]);
  if (!opts.inactive) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

export type AdminSort = "recientes" | "precio-asc" | "precio-desc" | "stock-asc" | "stock-desc" | "nombre";
export type AdminProduct = ProductRow & { collection_ids: string[] };
export const ADMIN_PAGE_SIZE = 48;

/** Listado del panel con filtros, orden y páginas. Incluye las colecciones de cada producto. */
export async function adminProductsPage(opts: { q?: string; kind?: string; inactive?: boolean; collection?: string; sort?: AdminSort; page?: number }): Promise<{ items: AdminProduct[]; total: number }> {
  const supabase = await createClient();
  let ids: string[] | null = null;
  if (opts.collection) {
    const { data } = await supabase.from("product_collections").select("product_id").eq("collection_id", opts.collection);
    ids = (data ?? []).map((r) => r.product_id);
    if (!ids.length) return { items: [], total: 0 };
  }
  let q = supabase.from("products").select(PRODUCT_COLS, { count: "exact" });
  if (ids) q = q.in("id", ids);
  if (opts.q) q = q.or(`name.ilike.%${opts.q.replace(/[%,()]/g, "")}%,sku.ilike.%${opts.q.replace(/[%,()]/g, "")}%`);
  if (opts.kind && ["sol", "optico", "lectura"].includes(opts.kind)) q = q.eq("kind", opts.kind as ProductRow["kind"]);
  if (!opts.inactive) q = q.eq("active", true);
  const s = opts.sort ?? "recientes";
  if (s === "precio-asc" || s === "precio-desc") q = q.order("price_clp", { ascending: s === "precio-asc" });
  else if (s === "stock-asc" || s === "stock-desc") q = q.order("stock", { ascending: s === "stock-asc" });
  else if (s === "nombre") q = q.order("name", { ascending: true });
  else q = q.order("updated_at", { ascending: false });
  q = q.order("id", { ascending: true });
  const page = Math.max(1, opts.page ?? 1);
  q = q.range((page - 1) * ADMIN_PAGE_SIZE, page * ADMIN_PAGE_SIZE - 1);
  const { data, count, error } = await q;
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const byProduct = new Map<string, string[]>();
  if (rows.length) {
    const { data: links } = await supabase.from("product_collections").select("product_id, collection_id").in("product_id", rows.map((r) => r.id));
    for (const l of links ?? []) byProduct.set(l.product_id, [...(byProduct.get(l.product_id) ?? []), l.collection_id]);
  }
  return { items: rows.map((r) => ({ ...r, collection_ids: byProduct.get(r.id) ?? [] })), total: count ?? 0 };
}

/** Anterior / siguiente por SKU (orden estable) para las flechas del editor. */
export async function adminProductNeighbors(sku: string): Promise<{ prev: { id: string; name: string } | null; next: { id: string; name: string } | null }> {
  const supabase = await createClient();
  const [{ data: prev }, { data: next }] = await Promise.all([
    supabase.from("products").select("id, name").lt("sku", sku).order("sku", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("products").select("id, name").gt("sku", sku).order("sku", { ascending: true }).limit(1).maybeSingle(),
  ]);
  return { prev: prev ?? null, next: next ?? null };
}

export async function adminGetProduct(id: string): Promise<ProductRow | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("products").select(PRODUCT_COLS).eq("id", id).maybeSingle();
  return data;
}

export async function adminListCollections(): Promise<CollectionView[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("collections_view").select("*").order("sort");
  return data ?? [];
}

/* ----- Opciones de producto (0010) ----- */
const PRESET_COLS = "id, slug, name, options, lens_info, created_at, updated_at" as const;

export const listOptionPresets = cache(async (): Promise<OptionPresetRow[]> => {
  const { data } = await createPublicClient().from("option_presets").select(PRESET_COLS).order("name");
  return data ?? [];
});

/** "Características de los Cristales": el texto propio del producto o, si no tiene, el de su preset. */
export async function productLensInfo(p: Pick<ProductRow, "lens_info" | "option_preset_id">): Promise<string | null> {
  if (p.lens_info) return p.lens_info;
  if (!p.option_preset_id) return null;
  const presets = await listOptionPresets();
  return presets.find((x) => x.id === p.option_preset_id)?.lens_info ?? null;
}

/* ----- Inventario (/admin/productos/inventario) ----- */
export type InventoryRow = Pick<ProductRow, "id" | "name" | "sku" | "stock" | "image_url" | "active" | "color_label" | "kind">;
export type InventoryView = "todos" | "bajo" | "agotados";

export async function adminInventoryPage(opts: { view: InventoryView; q?: string; page: number }): Promise<{ rows: InventoryRow[]; total: number; counts: Record<InventoryView, number> }> {
  const supabase = await createClient();
  let q = supabase.from("products").select("id, name, sku, stock, image_url, active, color_label, kind", { count: "exact" });
  if (opts.view === "bajo") q = q.gt("stock", 0).lte("stock", 2);
  if (opts.view === "agotados") q = q.lte("stock", 0);
  if (opts.q) { const c = opts.q.replace(/[%,()\\]/g, ""); q = q.or(`name.ilike.%${c}%,sku.ilike.%${c}%`); }
  const from = (Math.max(1, opts.page) - 1) * ADMIN_PAGE_SIZE;
  const head = { count: "exact" as const, head: true };
  const [{ data, count, error }, all, low, out] = await Promise.all([
    q.order("stock", { ascending: true }).order("sku", { ascending: true }).range(from, from + ADMIN_PAGE_SIZE - 1),
    supabase.from("products").select("id", head),
    supabase.from("products").select("id", head).gt("stock", 0).lte("stock", 2),
    supabase.from("products").select("id", head).lte("stock", 0),
  ]);
  if (error) throw new Error(error.message);
  return { rows: data ?? [], total: count ?? 0, counts: { todos: all.count ?? 0, bajo: low.count ?? 0, agotados: out.count ?? 0 } };
}
