import "server-only";
import { createClient } from "@/lib/supabase/server";
import { refundedTotal } from "./refunds";
import type { OrderRefundRow, OrderRow, OrderStatus } from "@/lib/supabase/database.types";

export const PAGE_SIZE = 20;
const PAID_STATUSES: OrderStatus[] = ["paid", "preparing", "shipped", "delivered"];

export const PAYMENT_COLS = "id, number, status, created_at, paid_at, guest_name, guest_email, total_clp, payment_method, payment_id, payment_url, payment_amount_clp, payment_state" as const;
export type PaymentOrder = Pick<OrderRow, "id" | "number" | "status" | "created_at" | "paid_at" | "guest_name" | "guest_email" | "total_clp" | "payment_method" | "payment_id" | "payment_url" | "payment_amount_clp" | "payment_state">;
export type PaymentRow = PaymentOrder & { refunds: OrderRefundRow[] };

/** Inicio del día de hoy en Chile, como ISO con su offset. */
export function startOfTodaySantiago(now = new Date()): string {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const tz = new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", timeZoneName: "longOffset" }).formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "GMT-03:00";
  const offset = tz.replace("GMT", "") || "+00:00";
  return new Date(`${ymd}T00:00:00${offset}`).toISOString();
}

/** Fecha YYYY-MM-DD de Chile → ISO del inicio (o fin) de ese día. */
function dayBoundary(ymd: string, end: boolean): string {
  const base = new Date(`${ymd}T12:00:00Z`);
  const start = startOfTodaySantiago(base);
  return end ? new Date(new Date(start).getTime() + 86_400_000).toISOString() : start;
}

export type FlowKpis = {
  today: { amount: number; count: number };
  week: { amount: number; count: number };
  month: { amount: number; count: number };
  refunded30: number;
  pending: number;
  created30: number;
  paid30: number;
};

/** Cobros Flow (por fecha de pago) y conversión de los pedidos creados en 30 días. */
export async function flowKpis(): Promise<FlowKpis> {
  const supabase = await createClient();
  const now = Date.now();
  const since30 = new Date(now - 30 * 86_400_000).toISOString();
  const since7 = new Date(now - 7 * 86_400_000).toISOString();
  const today = startOfTodaySantiago();
  const [paidRes, createdRes, pendingRes, refundsRes] = await Promise.all([
    supabase.from("orders").select("paid_at, payment_amount_clp, total_clp").eq("payment_method", "flow").not("paid_at", "is", null).gte("paid_at", since30).limit(5000),
    supabase.from("orders").select("paid_at").gte("created_at", since30).limit(5000),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.from("order_refunds").select("amount_clp, status").gte("created_at", since30).limit(2000),
  ]);
  if (paidRes.error) throw new Error(paidRes.error.message);
  const sum = (since: string) => {
    const rows = (paidRes.data ?? []).filter((o) => o.paid_at && o.paid_at >= since);
    return { amount: rows.reduce((n, o) => n + (o.payment_amount_clp ?? o.total_clp), 0), count: rows.length };
  };
  const created = createdRes.data ?? [];
  return {
    today: sum(today),
    week: sum(since7),
    month: sum(since30),
    refunded30: refundedTotal(refundsRes.data ?? []),
    pending: pendingRes.count ?? 0,
    created30: created.length,
    paid30: created.filter((o) => o.paid_at).length,
  };
}

export type PaymentFilters = { status?: OrderStatus; from?: string; to?: string; q?: string; page: number };

/** Pedidos cobrados (o por cobrar) con Flow, con sus reembolsos. Sesión admin (RLS). */
export async function listFlowPayments(f: PaymentFilters): Promise<{ rows: PaymentRow[]; total: number }> {
  const supabase = await createClient();
  let query = supabase.from("orders").select(PAYMENT_COLS, { count: "exact" }).eq("payment_method", "flow").order("created_at", { ascending: false });
  if (f.status) query = query.eq("status", f.status);
  if (f.from) query = query.gte("created_at", dayBoundary(f.from, false));
  if (f.to) query = query.lt("created_at", dayBoundary(f.to, true));
  if (f.q) {
    const clean = f.q.replace(/[%,()*#\s]/g, "");
    if (/^\d{1,9}$/.test(clean)) query = query.eq("number", Number(clean));
    else if (clean) query = query.ilike("guest_email", `%${clean}%`);
  }
  const from = (f.page - 1) * PAGE_SIZE;
  const { data, error, count } = await query.range(from, from + PAGE_SIZE - 1);
  if (error) throw new Error(error.message);
  const orders = data ?? [];
  const refunds = await refundsFor(orders.map((o) => o.id));
  return { rows: orders.map((o) => ({ ...o, refunds: refunds.get(o.id) ?? [] })), total: count ?? orders.length };
}

export async function refundsFor(orderIds: string[]): Promise<Map<string, OrderRefundRow[]>> {
  const out = new Map<string, OrderRefundRow[]>();
  if (orderIds.length === 0) return out;
  const supabase = await createClient();
  const { data, error } = await supabase.from("order_refunds").select("*").in("order_id", orderIds).order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  for (const r of data ?? []) out.set(r.order_id, [...(out.get(r.order_id) ?? []), r]);
  return out;
}

/** ¿Hay pedidos antiguos de Mercado Pago? (para mostrar el enlace a /admin/mercadopago). */
export async function hasMercadoPagoOrders(): Promise<boolean> {
  const supabase = await createClient();
  const { count } = await supabase.from("orders").select("id", { count: "exact", head: true }).eq("payment_method", "mercadopago");
  return (count ?? 0) > 0;
}

export const isPaidStatus = (s: OrderStatus) => PAID_STATUSES.includes(s);
