import "server-only";
import { cache } from "react";
import { createClient, createPublicClient } from "@/lib/supabase/server";
import type { PromotionRow } from "@/lib/supabase/database.types";
import { isLive, promotionAppliesTo, sortRules, type PromotionRule } from "./compute";

/** Columnas que anon puede leer (0019: grant por columna). */
const PUBLIC_COLS = "id, label, type, buy_qty, free_qty, percent, starts_at, ends_at, applies_to, collection_ids, kinds, combinable_with_codes, priority, created_at" as const;
type PublicPromotion = Pick<PromotionRow, "id" | "label" | "type" | "buy_qty" | "free_qty" | "percent" | "starts_at" | "ends_at" | "applies_to" | "collection_ids" | "kinds" | "combinable_with_codes" | "priority" | "created_at">;

/** Convierte filas a reglas puras, resolviendo el alcance (colecciones / tipos) a ids de producto. */
async function toRules(rows: PublicPromotion[], db: ReturnType<typeof createPublicClient>): Promise<PromotionRule[]> {
  const collectionIds = [...new Set(rows.filter((r) => r.applies_to === "collections").flatMap((r) => r.collection_ids))];
  const kinds = [...new Set(rows.filter((r) => r.applies_to === "kinds").flatMap((r) => r.kinds))];
  const [pcRes, kindRes] = await Promise.all([
    collectionIds.length ? db.from("product_collections").select("product_id, collection_id").in("collection_id", collectionIds) : Promise.resolve({ data: [] as Array<{ product_id: string; collection_id: string }> }),
    kinds.length ? db.from("products").select("id, kind").in("kind", kinds) : Promise.resolve({ data: [] as Array<{ id: string; kind: string }> }),
  ]);
  const pcs = pcRes.data ?? [];
  const prods = kindRes.data ?? [];
  return sortRules(
    rows.map((r) => ({
      id: r.id,
      label: r.label,
      type: r.type,
      buyQty: r.buy_qty,
      freeQty: r.free_qty,
      percent: r.percent,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      combinable: r.combinable_with_codes,
      priority: r.priority,
      createdAt: r.created_at,
      productIds:
        r.applies_to === "all"
          ? null
          : r.applies_to === "collections"
            ? [...new Set(pcs.filter((pc) => r.collection_ids.includes(pc.collection_id)).map((pc) => pc.product_id))]
            : prods.filter((p) => (r.kinds as string[]).includes(p.kind)).map((p) => p.id),
    })),
  );
}

/** Promociones vigentes para la tienda (RLS: solo activas y dentro de su vigencia). Nunca lanza. */
export const getLivePromotions = cache(async (): Promise<PromotionRule[]> => {
  try {
    const db = createPublicClient();
    const { data, error } = await db.from("promotions").select(PUBLIC_COLS);
    if (error) {
      console.error("[promotions] lectura pública:", error.message);
      return [];
    }
    return toRules(data ?? [], db);
  } catch (e) {
    console.error("[promotions]", e instanceof Error ? e.message : e);
    return [];
  }
});

/** Panel: todas las promociones (sesión admin, RLS). */
export async function adminListPromotions(): Promise<PromotionRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("promotions").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Panel: reglas de TODAS las promociones (también inactivas o futuras) para la vista previa. */
export async function adminPromotionRules(rows: PromotionRow[]): Promise<PromotionRule[]> {
  return toRules(rows, createPublicClient());
}

/** La promoción vigente que aplica a un producto (badge de la ficha), o null. */
export async function promotionForProduct(productId: string): Promise<PromotionRule | null> {
  const now = Date.now();
  const rules = await getLivePromotions();
  return rules.find((r) => isLive(r, now) && promotionAppliesTo(r, productId)) ?? null;
}
