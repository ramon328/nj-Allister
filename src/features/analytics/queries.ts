import "server-only";
import { createClient } from "@/lib/supabase/server";
import { PAID_STATUSES } from "@/features/customers/queries";

/**
 * Analíticas del panel, calculadas desde los pedidos pagados (con la sesión del admin, RLS).
 * "Venta" = pedido en estado pagado/preparando/enviado/entregado, fechado por paid_at (o created_at).
 * No hay registro de visitas en la base: la tasa de conversión no se muestra.
 */

export type Range = 7 | 30 | 90;
export const RANGES: Range[] = [7, 30, 90];
const TZ = "America/Santiago";
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
export const toDay = (iso: string | Date) => dayKey.format(typeof iso === "string" ? new Date(iso) : iso);

export type Kpi = { value: number; prev: number };
export type Analytics = {
  range: Range;
  sales: Kpi;
  orders: Kpi;
  aov: Kpi;
  units: Kpi;
  series: Array<{ day: string; sales: number; orders: number }>;
  topProducts: Array<{ id: string; name: string; units: number; revenue: number }>;
  byCollection: Array<{ name: string; revenue: number; units: number }>;
  byChannel: Array<{ name: string; revenue: number; orders: number }>;
  customers: { newCount: number; returningCount: number; newRevenue: number; returningRevenue: number };
  today: { sales: number; orders: number };
};

type PaidOrder = { id: string; total_clp: number; paid_at: string | null; created_at: string; guest_email: string };
const when = (o: PaidOrder) => o.paid_at ?? o.created_at;

export async function getAnalytics(range: Range): Promise<Analytics> {
  const supabase = await createClient();
  const now = Date.now();
  const since = new Date(now - range * 86_400_000);
  const prevSince = new Date(now - 2 * range * 86_400_000);

  // Todos los pagados (para saber quién ya había comprado antes) — volumen chico: tienda de nicho.
  const { data: all, error } = await supabase.from("orders").select("id, total_clp, paid_at, created_at, guest_email").in("status", PAID_STATUSES).order("created_at", { ascending: true }).limit(20_000);
  if (error) throw new Error(error.message);
  const paid = (all ?? []) as PaidOrder[];
  const cur = paid.filter((o) => new Date(when(o)) >= since);
  const prev = paid.filter((o) => { const d = new Date(when(o)); return d >= prevSince && d < since; });

  const ids = cur.map((o) => o.id);
  const prevIds = prev.map((o) => o.id);
  const [{ data: items }, { data: prevItems }, { data: attrib }] = await Promise.all([
    ids.length ? supabase.from("order_items").select("order_id, product_id, name, unit_price_clp, quantity, promo_free_units").in("order_id", ids) : Promise.resolve({ data: [] as never[] }),
    prevIds.length ? supabase.from("order_items").select("order_id, quantity").in("order_id", prevIds) : Promise.resolve({ data: [] as never[] }),
    ids.length ? supabase.from("order_attribution").select("order_id, utm_source, utm_medium, referrer").in("order_id", ids) : Promise.resolve({ data: [] as never[] }),
  ]);

  const sum = (list: PaidOrder[]) => list.reduce((n, o) => n + o.total_clp, 0);
  const sales = { value: sum(cur), prev: sum(prev) };
  const orders = { value: cur.length, prev: prev.length };
  const aov = { value: cur.length ? Math.round(sales.value / cur.length) : 0, prev: prev.length ? Math.round(sales.prev / prev.length) : 0 };
  const units = { value: (items ?? []).reduce((n, i) => n + i.quantity, 0), prev: (prevItems ?? []).reduce((n, i) => n + i.quantity, 0) };

  // Serie diaria con todos los días del rango (los días sin ventas cuentan como 0).
  const byDay = new Map<string, { sales: number; orders: number }>();
  for (let i = range - 1; i >= 0; i--) byDay.set(toDay(new Date(now - i * 86_400_000)), { sales: 0, orders: 0 });
  for (const o of cur) {
    const d = byDay.get(toDay(when(o)));
    if (d) { d.sales += o.total_clp; d.orders += 1; }
  }
  const series = [...byDay.entries()].map(([day, v]) => ({ day, ...v }));
  const todayKey = toDay(new Date(now));
  const today = byDay.get(todayKey) ?? { sales: 0, orders: 0 };

  // Productos: ingreso de línea sin las unidades gratis de promociones.
  const prod = new Map<string, { id: string; name: string; units: number; revenue: number }>();
  for (const i of items ?? []) {
    const p = prod.get(i.product_id) ?? { id: i.product_id, name: i.name, units: 0, revenue: 0 };
    p.units += i.quantity;
    p.revenue += i.unit_price_clp * Math.max(0, i.quantity - (i.promo_free_units ?? 0));
    prod.set(i.product_id, p);
  }
  const topProducts = [...prod.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8);

  // Colecciones: un producto puede estar en varias (se cuenta en cada una).
  const productIds = [...prod.keys()];
  const byCollection: Analytics["byCollection"] = [];
  if (productIds.length) {
    const [{ data: links }, { data: cols }] = await Promise.all([
      supabase.from("product_collections").select("product_id, collection_id").in("product_id", productIds),
      supabase.from("collections").select("id, name"),
    ]);
    const name = new Map((cols ?? []).map((c) => [c.id, c.name]));
    const acc = new Map<string, { name: string; revenue: number; units: number }>();
    for (const l of links ?? []) {
      const p = prod.get(l.product_id);
      const n = name.get(l.collection_id);
      if (!p || !n) continue;
      const a = acc.get(l.collection_id) ?? { name: n, revenue: 0, units: 0 };
      a.revenue += p.revenue;
      a.units += p.units;
      acc.set(l.collection_id, a);
    }
    byCollection.push(...[...acc.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8));
  }

  // Canal: utm_source / referente / directo.
  const att = new Map((attrib ?? []).map((a) => [a.order_id, a]));
  const ch = new Map<string, { name: string; revenue: number; orders: number }>();
  for (const o of cur) {
    const a = att.get(o.id);
    const name = channelName(a?.utm_source ?? null, a?.utm_medium ?? null, a?.referrer ?? null, Boolean(a));
    const c = ch.get(name) ?? { name, revenue: 0, orders: 0 };
    c.revenue += o.total_clp;
    c.orders += 1;
    ch.set(name, c);
  }
  const byChannel = [...ch.values()].sort((a, b) => b.revenue - a.revenue);

  // Nuevos vs. recurrentes: ¿el correo tenía un pedido pagado antes de este?
  const firstPaid = new Map<string, string>();
  for (const o of paid) {
    const e = o.guest_email.toLowerCase();
    const w = when(o);
    const prevFirst = firstPaid.get(e);
    if (!prevFirst || w < prevFirst) firstPaid.set(e, w);
  }
  const customers = { newCount: 0, returningCount: 0, newRevenue: 0, returningRevenue: 0 };
  const seenNew = new Set<string>();
  const seenRet = new Set<string>();
  for (const o of cur) {
    const e = o.guest_email.toLowerCase();
    const isReturning = (firstPaid.get(e) ?? when(o)) < when(o);
    if (isReturning) { customers.returningRevenue += o.total_clp; seenRet.add(e); }
    else { customers.newRevenue += o.total_clp; seenNew.add(e); }
  }
  customers.newCount = seenNew.size;
  customers.returningCount = [...seenRet].filter((e) => !seenNew.has(e)).length;

  return { range, sales, orders, aov, units, series, topProducts, byCollection, byChannel, customers, today };
}

const SOURCE_NAMES: Array<[RegExp, string]> = [
  [/^(fb|facebook|meta|ig|instagram)/i, "Meta (Facebook / Instagram)"],
  [/^(tiktok|tt)/i, "TikTok"],
  [/^google/i, "Google"],
  [/^(email|correo|newsletter|mail)/i, "Correo"],
  [/^(whatsapp|wa)/i, "WhatsApp"],
];
function channelName(source: string | null, medium: string | null, referrer: string | null, tracked: boolean): string {
  const s = source?.trim();
  if (s) return SOURCE_NAMES.find(([re]) => re.test(s))?.[1] ?? (medium ? `${s} / ${medium}` : s);
  if (referrer) {
    try {
      const host = new URL(referrer).hostname.replace(/^www\./, "");
      const named = SOURCE_NAMES.find(([re]) => re.test(host.replace(/^(l|lm|m)\./, "")))?.[1];
      return named ? `${named} · orgánico` : host;
    } catch {
      return "Otros sitios";
    }
  }
  return tracked ? "Directo" : "Sin datos de origen";
}
