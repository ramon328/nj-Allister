import "server-only";
import { createClient } from "@/lib/supabase/server";
import { formatCLP } from "@/lib/format";

/* Avisos de la campana del panel (como la bandeja de Shopify): se arman con lo que ya guarda la tienda
   (pedidos, pagos, alertas de pago y cancelaciones de los últimos 14 días, más el stock bajo actual).
   No hay tabla propia: lo "leído" se guarda en el navegador (fecha del último vistazo). */

export type NotificationKind = "order" | "paid" | "alert" | "cancelled" | "stock";
export type AdminNotification = { id: string; kind: NotificationKind; title: string; detail: string; href: string; at: string | null };

const DAYS = 14;
const LIMIT = 25;
const firstName = (n: string | null) => (n ?? "").trim().split(/\s+/)[0] || "Cliente";

export async function loadAdminNotifications(): Promise<AdminNotification[]> {
  try {
    const supabase = await createClient();
    const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
    const [created, paid, events, low] = await Promise.all([
      supabase.from("orders").select("id, number, guest_name, total_clp, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(LIMIT),
      supabase.from("orders").select("id, number, guest_name, total_clp, paid_at").gte("paid_at", since).order("paid_at", { ascending: false }).limit(LIMIT),
      supabase
        .from("order_events")
        .select("id, order_id, to_status, note, internal, created_at")
        .gte("created_at", since)
        .or("and(internal.eq.true,note.like.⚠*),and(internal.eq.false,to_status.eq.cancelled)")
        .order("created_at", { ascending: false })
        .limit(LIMIT),
      supabase.from("products").select("id", { count: "exact", head: true }).eq("active", true).lte("stock", 2),
    ]);

    const numbers = new Map<string, number>();
    for (const o of [...(created.data ?? []), ...(paid.data ?? [])]) numbers.set(o.id, o.number);
    const missing = [...new Set((events.data ?? []).map((e) => e.order_id).filter((id) => !numbers.has(id)))];
    if (missing.length) {
      const { data } = await supabase.from("orders").select("id, number").in("id", missing);
      for (const o of data ?? []) numbers.set(o.id, o.number);
    }
    const label = (id: string) => (numbers.has(id) ? `Pedido #${numbers.get(id)}` : "Pedido");

    const items: AdminNotification[] = [];
    for (const o of created.data ?? []) {
      items.push({ id: `n-${o.id}`, kind: "order", title: `Nuevo pedido #${o.number}`, detail: `${firstName(o.guest_name)} · ${formatCLP(o.total_clp)}`, href: `/admin/pedidos/${o.id}`, at: o.created_at });
    }
    for (const o of paid.data ?? []) {
      if (!o.paid_at) continue;
      items.push({ id: `p-${o.id}`, kind: "paid", title: `Pago recibido · #${o.number}`, detail: `${formatCLP(o.total_clp)} · listo para preparar`, href: `/admin/pedidos/${o.id}`, at: o.paid_at });
    }
    for (const e of events.data ?? []) {
      if (e.internal) {
        const note = (e.note ?? "").replace(/^⚠\s*/, "").replace(/^REVISAR PAGO\s*\([^)]*\):\s*/i, "");
        items.push({ id: `a-${e.id}`, kind: "alert", title: `Revisar pago · ${label(e.order_id)}`, detail: note.slice(0, 140), href: `/admin/pedidos/${e.order_id}`, at: e.created_at });
      } else {
        items.push({ id: `c-${e.id}`, kind: "cancelled", title: `${label(e.order_id)} cancelado`, detail: e.note?.slice(0, 140) || "Se liberó el stock reservado.", href: `/admin/pedidos/${e.order_id}`, at: e.created_at });
      }
    }
    items.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
    const list = items.slice(0, LIMIT);
    const lowCount = low.count ?? 0;
    if (lowCount) {
      list.unshift({ id: "stock", kind: "stock", title: `${lowCount} ${lowCount === 1 ? "producto" : "productos"} con poco stock`, detail: "2 unidades o menos. Revisa el inventario.", href: "/admin/productos/inventario", at: null });
    }
    return list;
  } catch (e) {
    console.error("[admin] avisos", e instanceof Error ? e.message : e);
    return [];
  }
}
