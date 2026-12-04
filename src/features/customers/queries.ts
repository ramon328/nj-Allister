import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { OrderAddress, OrderStatus, OrderView } from "@/lib/supabase/database.types";
import { ORDER_COLS } from "@/features/orders/queries";

/**
 * Clientes del panel. No hay tabla propia: se derivan de los pedidos (correo del comprador) y de
 * las cuentas creadas (profiles con rol customer). El correo en minúsculas une ambas fuentes.
 * Todo con la sesión del admin (RLS: orders/profiles solo admin).
 */

export const PAID_STATUSES: OrderStatus[] = ["paid", "preparing", "shipped", "delivered"];

export type CustomerSummary = {
  key: string;
  email: string;
  name: string;
  phone: string | null;
  orders: number;
  paidOrders: number;
  spent: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  hasAccount: boolean;
  accountSince: string | null;
};

/** Clave de URL estable y sin caracteres raros (base64url del correo). */
export const customerKey = (email: string) => Buffer.from(email.trim().toLowerCase(), "utf8").toString("base64url");
export function emailFromKey(key: string): string | null {
  try {
    const email = Buffer.from(key, "base64url").toString("utf8");
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160 ? email.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Todos los clientes (pedidos + cuentas), del más reciente al más antiguo. Memoizado por request. */
export const listCustomers = cache(async (): Promise<CustomerSummary[]> => {
  const supabase = await createClient();
  const [{ data: orders, error }, { data: profiles }] = await Promise.all([
    supabase.from("orders").select("guest_email, guest_name, guest_phone, status, total_clp, created_at").order("created_at", { ascending: false }).limit(10_000),
    supabase.from("profiles").select("email, full_name, phone, created_at").eq("role", "customer").limit(10_000),
  ]);
  if (error) throw new Error(error.message);
  const map = new Map<string, CustomerSummary>();
  const get = (email: string, name: string, phone: string | null) => {
    const k = email.toLowerCase();
    let c = map.get(k);
    if (!c) {
      c = { key: customerKey(k), email: k, name, phone, orders: 0, paidOrders: 0, spent: 0, firstOrderAt: null, lastOrderAt: null, hasAccount: false, accountSince: null };
      map.set(k, c);
    }
    return c;
  };
  // Pedidos vienen del más nuevo al más viejo: el primero define nombre y teléfono vigentes.
  for (const o of orders ?? []) {
    const c = get(o.guest_email, o.guest_name, o.guest_phone);
    c.orders += 1;
    c.lastOrderAt ??= o.created_at;
    c.firstOrderAt = o.created_at;
    if (PAID_STATUSES.includes(o.status)) {
      c.paidOrders += 1;
      c.spent += o.total_clp;
    }
  }
  for (const p of profiles ?? []) {
    const c = get(p.email, p.full_name ?? p.email.split("@")[0], p.phone);
    c.hasAccount = true;
    c.accountSince = p.created_at;
    if (!c.name && p.full_name) c.name = p.full_name;
    c.phone ??= p.phone;
  }
  return [...map.values()].sort((a, b) => (b.lastOrderAt ?? b.accountSince ?? "").localeCompare(a.lastOrderAt ?? a.accountSince ?? ""));
});

export type CustomerFilter = { q?: string; segment?: "todos" | "compradores" | "recurrentes" | "cuentas" | "sin-compra" };

export function filterCustomers(list: CustomerSummary[], f: CustomerFilter): CustomerSummary[] {
  const q = f.q?.trim().toLowerCase();
  const digits = q?.replace(/\D/g, "") ?? "";
  const matches = (c: CustomerSummary) => !q || c.email.includes(q) || c.name.toLowerCase().includes(q) || (digits.length >= 3 && (c.phone ?? "").replace(/\D/g, "").includes(digits));
  return list.filter((c) => {
    if (!matches(c)) return false;
    switch (f.segment) {
      case "compradores": return c.paidOrders > 0;
      case "recurrentes": return c.paidOrders > 1;
      case "cuentas": return c.hasAccount;
      case "sin-compra": return c.paidOrders === 0;
      default: return true;
    }
  });
}

export type CustomerDetail = {
  summary: CustomerSummary;
  orders: OrderView[];
  addresses: Array<OrderAddress & { uses: number }>;
  note: { text: string; updatedAt: string | null };
};

export async function getCustomer(email: string): Promise<CustomerDetail | null> {
  const summary = (await listCustomers()).find((c) => c.email === email);
  if (!summary) return null;
  const supabase = await createClient();
  const [{ data: orders }, { data: note }] = await Promise.all([
    supabase.from("orders_view").select(ORDER_COLS).ilike("guest_email", email.replace(/[\\%_]/g, (m) => `\\${m}`)).order("created_at", { ascending: false }).limit(200),
    supabase.from("customer_notes").select("note, updated_at").eq("email", email).maybeSingle(),
  ]);
  const byAddr = new Map<string, OrderAddress & { uses: number }>();
  for (const o of orders ?? []) {
    const a = o.address;
    if (!a?.street) continue;
    const k = [a.street, a.number, a.apartment, a.comuna].join("|").toLowerCase();
    const cur = byAddr.get(k);
    if (cur) cur.uses += 1;
    else byAddr.set(k, { ...a, uses: 1 });
  }
  return { summary, orders: orders ?? [], addresses: [...byAddr.values()], note: { text: note?.note ?? "", updatedAt: note?.updated_at ?? null } };
}
