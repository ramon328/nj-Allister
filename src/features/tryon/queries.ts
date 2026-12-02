import "server-only";
import { cache } from "react";
import { createPublicClient } from "@/lib/supabase/server";
import type { ProductCard } from "@/features/catalog/queries";
import localModels from "./live/local-models.json";

/**
 * Modelos generados en local con `meshy-3d.mjs --local` (public/models/glasses).
 * Sirven mientras la migración 0003 no esté aplicada; la DB manda si hay ambos.
 */
const LOCAL: Record<string, string> = localModels;

const TRYON_COLS = "id, sku, slug, name, model_code, color_label, color_hex, kind, price_clp, compare_price_clp, image_url, gallery_images, variants, stock, featured, tags" as const;

export type TryOnProduct = ProductCard & { model_3d_url: string };

/**
 * URLs de modelo 3D por SKU desde la DB. Si la columna aún no existe (migración
 * 0003 pendiente) la consulta falla y se sigue solo con los modelos locales.
 */
const dbModels = cache(async (): Promise<Map<string, string>> => {
  const { data, error } = await createPublicClient()
    .from("products")
    .select("sku, model_3d_url")
    .eq("active", true)
    .not("model_3d_url", "is", null);
  if (error || !data) return new Map();
  return new Map(data.flatMap((r) => (r.model_3d_url ? [[r.sku, r.model_3d_url] as const] : [])));
});

/** .glb del probador para un SKU, o null si el lente aún no tiene modelo. */
export async function modelUrlFor(sku: string): Promise<string | null> {
  return (await dbModels()).get(sku) ?? LOCAL[sku] ?? null;
}

/** Lentes activos con modelo 3D, para el índice del probador. */
export const listTryOnProducts = cache(async (): Promise<TryOnProduct[]> => {
  const urls = new Map([...Object.entries(LOCAL), ...(await dbModels())]);
  if (urls.size === 0) return [];
  const { data } = await createPublicClient()
    .from("products")
    .select(TRYON_COLS)
    .eq("active", true)
    .in("sku", [...urls.keys()])
    .order("featured", { ascending: false })
    .order("stock", { ascending: false });
  return (data ?? []).flatMap((p) => {
    const url = urls.get(p.sku);
    return url ? [{ ...p, model_3d_url: url }] : [];
  });
});
