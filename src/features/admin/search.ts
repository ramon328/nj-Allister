"use server";

import { createClient } from "@/lib/supabase/server";
import { assertAdmin } from "@/lib/auth/session";
import { formatCLP } from "@/lib/format";
import { ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { listCustomers } from "@/features/customers/queries";

export type SearchHitAdmin = { group: "Pedidos" | "Productos" | "Clientes"; id: string; title: string; sub: string; href: string };

/** Búsqueda global del panel (⌘K): pedidos por N°/correo/nombre, productos por nombre/SKU y clientes. */
export async function adminSearch(raw: string): Promise<SearchHitAdmin[]> {
  await assertAdmin();
  const q = raw.trim().replace(/^#/, "").replace(/[%,()\\]/g, "").slice(0, 60);
  if (q.length < 2 && !/^\d+$/.test(q)) return [];
  const supabase = await createClient();
  const like = `%${q}%`;
  const ordersQ = supabase.from("orders").select("id, number, guest_name, guest_email, total_clp, status").order("created_at", { ascending: false }).limit(5);
  const [{ data: orders }, { data: products }, customers] = await Promise.all([
    /^\d+$/.test(q) ? ordersQ.eq("number", Number(q)) : ordersQ.or(`guest_email.ilike.${like},guest_name.ilike.${like}`),
    supabase.from("products").select("id, name, sku, price_clp, active").or(`name.ilike.${like},sku.ilike.${like}`).order("active", { ascending: false }).limit(6),
    listCustomers(),
  ]);
  const lower = q.toLowerCase();
  return [
    ...(orders ?? []).map((o): SearchHitAdmin => ({ group: "Pedidos", id: o.id, title: `Pedido #${o.number}`, sub: `${o.guest_name} · ${formatCLP(o.total_clp)} · ${ORDER_STATUS_LABEL[o.status].label}`, href: `/admin/pedidos/${o.id}` })),
    ...(products ?? []).map((p): SearchHitAdmin => ({ group: "Productos", id: p.id, title: p.name, sub: `${p.sku} · ${formatCLP(p.price_clp)}${p.active ? "" : " · Oculto"}`, href: `/admin/productos/${p.id}` })),
    ...customers
      .filter((c) => c.email.includes(lower) || c.name.toLowerCase().includes(lower))
      .slice(0, 5)
      .map((c): SearchHitAdmin => ({ group: "Clientes", id: c.key, title: c.name || c.email, sub: `${c.email} · ${c.paidOrders} ${c.paidOrders === 1 ? "pedido" : "pedidos"}`, href: `/admin/clientes/${c.key}` })),
  ];
}
