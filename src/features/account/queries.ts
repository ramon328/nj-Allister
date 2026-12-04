import "server-only";
import { cache } from "react";
import { createClient, createPublicClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionProfile, isStaff } from "@/lib/auth/session";
import { CARD_COLS, type ProductCard } from "@/features/catalog/queries";
import type { OrderItemRow, OrderView } from "@/lib/supabase/database.types";
import type { AccountSummary } from "./schemas";

/** Ids de "Me gusta" del usuario, una sola consulta por request (RLS: solo las propias). */
export const getFavoriteIds = cache(async (userId: string): Promise<string[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("favorites").select("product_id").eq("user_id", userId).order("created_at", { ascending: false }).limit(500);
  return (data ?? []).map((r) => r.product_id);
});

/** Resumen para el header: nombre, correo, si puede ver el panel (rol leído del servidor) y sus "Me gusta". */
export async function getAccountSummary(): Promise<AccountSummary> {
  const profile = await getSessionProfile();
  if (!profile || profile.disabled) return { user: null, favorites: [] };
  const favorites = await getFavoriteIds(profile.id);
  return { user: { name: profile.full_name, email: profile.email, isAdmin: isStaff(profile) }, favorites };
}

/** Productos marcados con "Me gusta" (más recientes primero). Los productos ya no activos no se muestran. */
export async function listFavoriteProducts(userId: string): Promise<ProductCard[]> {
  const ids = await getFavoriteIds(userId);
  if (ids.length === 0) return [];
  const { data } = await createPublicClient().from("products").select(CARD_COLS).eq("active", true).in("id", ids);
  const byId = new Map((data ?? []).map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter((p): p is ProductCard => Boolean(p));
}

export type MyOrder = Pick<OrderView, "id" | "number" | "status" | "total_clp" | "created_at" | "units"> & {
  items: Pick<OrderItemRow, "name" | "image_url" | "quantity">[];
};

/**
 * Como Shopify: los pedidos hechos como invitado con el correo de la cuenta pasan a la cuenta.
 * Solo si Supabase confirmó ese correo (si no, alguien podría registrarse con un correo ajeno y ver
 * sus pedidos). Idempotente; una vez por request.
 */
export const claimGuestOrders = cache(async (userId: string): Promise<void> => {
  try {
    const admin = createAdminClient();
    const { data } = await admin.auth.admin.getUserById(userId);
    const email = data.user?.email?.trim().toLowerCase();
    if (!email || !data.user?.email_confirmed_at) return;
    await admin.from("orders").update({ user_id: userId }).is("user_id", null).ilike("guest_email", email.replace(/[\\%_]/g, (m) => `\\${m}`));
  } catch (e) {
    console.error("[cuenta] asociar pedidos de invitado", e instanceof Error ? e.message : e);
  }
});

/** Pedidos vinculados a la cuenta (orders.user_id), con miniaturas. Service role filtrado por el id verificado. */
export async function listMyOrders(userId: string, limit = 50): Promise<MyOrder[]> {
  await claimGuestOrders(userId);
  const admin = createAdminClient();
  const { data: orders } = await admin
    .from("orders_view")
    .select("id, number, status, total_clp, created_at, units")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (!orders || orders.length === 0) return [];
  const { data: items } = await admin.from("order_items").select("order_id, name, image_url, quantity").in("order_id", orders.map((o) => o.id));
  const grouped = new Map<string, MyOrder["items"]>();
  for (const it of items ?? []) {
    const list = grouped.get(it.order_id) ?? [];
    list.push({ name: it.name, image_url: it.image_url, quantity: it.quantity });
    grouped.set(it.order_id, list);
  }
  return orders.map((o) => ({ ...o, items: grouped.get(o.id) ?? [] }));
}

/** Conteo de pedidos de la cuenta (para las cifras del perfil). */
export async function countMyOrders(userId: string): Promise<number> {
  await claimGuestOrders(userId);
  const { count } = await createAdminClient().from("orders").select("id", { count: "exact", head: true }).eq("user_id", userId);
  return count ?? 0;
}

/** Teléfono del perfil (columna nueva, fuera del perfil de sesión para no tocar sus consumidores). */
export async function getProfilePhone(userId: string): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("phone").eq("id", userId).maybeSingle();
  return data?.phone ?? null;
}
