"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import type { FormState } from "@/lib/form-state";
import { hashValue, ourHashes, parseSnapshot, SNAPSHOT_VERSION, type ProductLike } from "./shared";
import type { SyncConflict, SyncSnapshot } from "./types";

const input = z.object({ runId: z.string().uuid(), index: z.number().int().min(0).max(5000), choice: z.enum(["ours", "shopify"]) });

/**
 * Resuelve un conflicto del último informe:
 * - "ours": se conserva lo editado en el panel y se marca la versión de Shopify como vista (no se vuelve a reportar).
 * - "shopify": lo nuestro pasa a ser la base; la próxima sincronización aplica la versión de Shopify
 *   (en un salto de precio grande se aplica de inmediato el precio de Shopify).
 */
export async function resolveSyncConflict(runId: string, index: number, choice: "ours" | "shopify"): Promise<FormState> {
  await assertAdmin();
  const parsed = input.safeParse({ runId, index, choice });
  if (!parsed.success) return { status: "error", message: "Solicitud inválida." };
  const sb = createAdminClient();
  const { data: run } = await sb.from("sync_runs").select("id, conflicts").eq("id", runId).maybeSingle();
  const list = (Array.isArray(run?.conflicts) ? run.conflicts : []) as unknown as SyncConflict[];
  const c = list[index];
  if (!run || !c || c.resolved || (c.reason !== "editado-en-panel" && c.reason !== "cambio-de-precio-grande")) return { status: "error", message: "Ese conflicto ya no está pendiente." };
  const base = (v: unknown): SyncSnapshot => {
    const s = parseSnapshot(v);
    return s && s.v === SNAPSHOT_VERSION ? s : { v: SNAPSHOT_VERSION, src: {}, db: {} };
  };

  if (c.entity === "product") {
    const { data: p } = await sb.from("products").select("id, sku, slug, name, description, price_clp, compare_price_clp, stock, variants, tags, image_url, gallery_images, active, updated_at, shopify_sync").eq("id", c.id).maybeSingle();
    if (!p) return { status: "error", message: "Producto no encontrado." };
    const ours = ourHashes(p as unknown as ProductLike) as Record<string, string>;
    const snap = base(p.shopify_sync);
    const update: { shopify_sync?: Json; shopify_updated_at?: null; price_clp?: number; compare_price_clp?: number | null } = {};
    if (c.reason === "cambio-de-precio-grande" && choice === "shopify") {
      const t = c.theirs as { precio?: number; tachado?: number | null };
      if (typeof t.precio !== "number") return { status: "error", message: "Precio inválido." };
      update.price_clp = t.precio;
      update.compare_price_clp = typeof t.tachado === "number" && t.tachado > t.precio ? t.tachado : null;
      snap.src.price = c.src;
      snap.db.price = hashValue({ price: update.price_clp, compare: update.compare_price_clp });
    } else if (choice === "ours") {
      snap.src[c.field] = c.src;
      snap.db[c.field] = ours[c.field];
    } else {
      snap.db[c.field] = ours[c.field];
      delete snap.src[c.field];
      update.shopify_updated_at = null;
    }
    update.shopify_sync = snap as unknown as Json;
    const { error } = await sb.from("products").update(update).eq("id", p.id);
    if (error) return { status: "error", message: error.message };
    revalidatePath(`/lentes/${p.slug}`);
  } else {
    const { data: col } = await sb.from("collections").select("id, intro, shopify_sync").eq("id", c.id).maybeSingle();
    if (!col) return { status: "error", message: "Colección no encontrada." };
    const snap = base(col.shopify_sync);
    let ours = hashValue(col.intro ?? null);
    if (c.field === "membership") {
      const { data: rows } = await sb.from("product_collections").select("product_id, position, products!inner(shopify_id)").eq("collection_id", col.id).not("products.shopify_id", "is", null);
      const members = ((rows ?? []) as unknown as { product_id: string; position: number | null }[]).sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
      ours = hashValue(members.map((m) => `${m.product_id}:${m.position ?? ""}`).sort());
    }
    snap.db[c.field] = ours;
    if (choice === "ours") snap.src[c.field] = c.src;
    else delete snap.src[c.field];
    const { error } = await sb.from("collections").update({ shopify_sync: snap as unknown as Json, ...(choice === "shopify" ? { shopify_updated_at: null } : {}) }).eq("id", col.id);
    if (error) return { status: "error", message: error.message };
  }
  list[index] = { ...c, resolved: choice };
  await sb.from("sync_runs").update({ conflicts: list as unknown as Json }).eq("id", runId);
  revalidatePath("/admin/productos/shopify");
  return { status: "success", message: choice === "ours" ? "Se conserva la versión del panel." : c.reason === "cambio-de-precio-grande" ? "Se aplicó el precio de Shopify." : "Listo: la próxima sincronización aplicará la versión de Shopify." };
}
