import "server-only";
import { flowConfigured, flowTokenFromUrl, getFlowStatus, getFlowStatusByCommerceId, getFlowStatusByFlowOrder, orderIdFromCommerceOrder, type FlowPaymentStatus } from "@/lib/payments/flow";
import type { OrderRow } from "@/lib/supabase/database.types";

/**
 * Estado en vivo de un cobro Flow para la tabla de /admin/pagos.
 * Para no saturar a Flow: máximo 3 consultas simultáneas por instancia y caché de 60 s
 * (la invalida "Sincronizar"). Mismo orden de búsqueda que la conciliación de confirm.ts:
 * token del link guardado → flowOrder guardado → commerceOrder = id del pedido.
 */

export type FlowLive =
  | { kind: "ok"; pago: FlowPaymentStatus }
  | { kind: "not_found" }
  | { kind: "error" }
  | { kind: "not_configured" };

type LiveOrder = Pick<OrderRow, "id" | "payment_id" | "payment_url">;

const TTL_MS = 60_000;
const MAX_CONCURRENT = 3;
const cache = new Map<string, { at: number; value: FlowLive }>();
let running = 0;
const queue: Array<() => void> = [];

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => queue.push(resolve));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    queue.shift()?.();
  }
}

const keyOf = (o: LiveOrder) => `${o.id}|${o.payment_id ?? ""}|${flowTokenFromUrl(o.payment_url) ?? ""}`;

export function forgetFlowLive(orderId: string) {
  for (const k of cache.keys()) if (k.startsWith(`${orderId}|`)) cache.delete(k);
}

async function lookup(o: LiveOrder): Promise<FlowLive> {
  const token = flowTokenFromUrl(o.payment_url);
  let pago: FlowPaymentStatus | null = null;
  if (token) {
    try {
      pago = await getFlowStatus(token);
    } catch {
      pago = null;
    }
  }
  if (!pago && o.payment_id) pago = await getFlowStatusByFlowOrder(o.payment_id);
  if (!pago) pago = await getFlowStatusByCommerceId(o.id);
  if (!pago) return token || o.payment_id ? { kind: "error" } : { kind: "not_found" };
  return orderIdFromCommerceOrder(pago.commerceOrder) === o.id ? { kind: "ok", pago } : { kind: "not_found" };
}

export async function getFlowLive(o: LiveOrder): Promise<FlowLive> {
  if (!flowConfigured()) return { kind: "not_configured" };
  const key = keyOf(o);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await limited(() => lookup(o));
  // Los errores no se guardan: el próximo intento vuelve a consultar.
  if (value.kind !== "error") cache.set(key, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value ?? "");
  return value;
}

type Tone = "neutral" | "ok" | "warn" | "bad" | "info";
export const FLOW_STATUS_LABEL: Record<1 | 2 | 3 | 4, { label: string; tone: Tone }> = {
  1: { label: "Pendiente", tone: "warn" },
  2: { label: "Pagado", tone: "ok" },
  3: { label: "Rechazado", tone: "bad" },
  4: { label: "Anulado", tone: "neutral" },
};

/** Medio de pago legible (Flow devuelve p. ej. "Webpay", "Servipag", "Multicaja", "Mach"). */
export function flowMedia(pago: FlowPaymentStatus): string | null {
  return pago.paymentData?.media || pago.pending_info?.media || null;
}
