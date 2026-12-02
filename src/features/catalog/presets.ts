import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, OptionPresetRow, ProductKind } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;
export type PresetTarget = { id: string; sku: string; slug: string; name: string; hasOptions: boolean; presetId: string | null };

/** Productos de una colección y/o tipo (incluye ocultos), con la sesión del admin (RLS). */
export async function findPresetTargets(db: Db, f: { collectionId?: string; kind?: ProductKind }, limit = 1000): Promise<PresetTarget[]> {
  let ids: string[] | null = null;
  if (f.collectionId) {
    const { data } = await db.from("product_collections").select("product_id").eq("collection_id", f.collectionId);
    ids = (data ?? []).map((r) => r.product_id);
    if (!ids.length) return [];
  }
  let q = db.from("products").select("id, sku, slug, name, options, option_preset_id").order("sku").limit(limit);
  if (ids) q = q.in("id", ids);
  if (f.kind) q = q.eq("kind", f.kind);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => ({ id: p.id, sku: p.sku, slug: p.slug, name: p.name, hasOptions: p.options.length > 0, presetId: p.option_preset_id }));
}

/** Copia las opciones del preset (o las quita) en esos productos. Devuelve cuántos cambiaron. */
export async function applyPreset(db: Db, preset: Pick<OptionPresetRow, "id" | "options">, ids: string[], mode: "aplicar" | "quitar"): Promise<number> {
  if (!ids.length) return 0;
  const patch = mode === "aplicar" ? { options: preset.options, option_preset_id: preset.id } : { options: [], option_preset_id: null };
  let n = 0;
  // Lotes: .in() viaja en la URL.
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await db.from("products").update(patch).in("id", ids.slice(i, i + 150)).select("id");
    if (error) throw new Error(error.message);
    n += data?.length ?? 0;
  }
  return n;
}
