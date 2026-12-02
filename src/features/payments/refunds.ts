import type { OrderRefundRow, OrderRefundStatus, OrderStatus } from "@/lib/supabase/database.types";

// Reglas puras de reembolsos (sin servidor ni red): las usan la página, las acciones y los tests.

type Tone = "neutral" | "ok" | "warn" | "bad" | "info";

export const REFUND_STATUS_LABEL: Record<OrderRefundStatus, { label: string; tone: Tone }> = {
  requested: { label: "Solicitando", tone: "warn" },
  created: { label: "Esperando datos del cliente", tone: "warn" },
  accepted: { label: "Aceptado, en transferencia", tone: "info" },
  refunded: { label: "Reembolsado", tone: "ok" },
  rejected: { label: "Rechazado", tone: "bad" },
  canceled: { label: "Anulado", tone: "neutral" },
  error: { label: "Falló al crear", tone: "bad" },
};

/** Estados que comprometen dinero (cuentan contra el monto pagado). */
export const REFUND_COUNTS: OrderRefundStatus[] = ["requested", "created", "accepted", "refunded"];
/** Estados en curso: Flow todavía puede cambiarlos (se consultan al sincronizar). */
export const REFUND_IN_FLIGHT: OrderRefundStatus[] = ["requested", "created", "accepted"];

/** Estados del pedido en que el pago ya se cobró y se puede devolver. */
export const REFUNDABLE_ORDER_STATUSES: OrderStatus[] = ["paid", "preparing", "shipped", "delivered", "cancelled"];

export const refundedTotal = (refunds: Pick<OrderRefundRow, "status" | "amount_clp">[]) =>
  refunds.filter((r) => REFUND_COUNTS.includes(r.status)).reduce((n, r) => n + r.amount_clp, 0);

export const hasRefundInFlight = (refunds: Pick<OrderRefundRow, "status">[]) => refunds.some((r) => REFUND_IN_FLIGHT.includes(r.status));

/** Cuánto se puede devolver todavía: pagado − ya comprometido (nunca negativo). */
export function refundableAmount(paid: number | null, refunds: Pick<OrderRefundRow, "status" | "amount_clp">[]): number {
  if (!paid || paid <= 0) return 0;
  return Math.max(0, paid - refundedTotal(refunds));
}

export type RefundCheck = { ok: true } | { ok: false; message: string };

/** Valida un monto a reembolsar contra lo pagado y lo ya devuelto. */
export function validateRefundAmount(amount: number, paid: number | null, refunds: Pick<OrderRefundRow, "status" | "amount_clp">[]): RefundCheck {
  if (!Number.isInteger(amount) || amount <= 0) return { ok: false, message: "Escribe un monto entero mayor que cero." };
  if (hasRefundInFlight(refunds as Pick<OrderRefundRow, "status">[])) return { ok: false, message: "Ya hay un reembolso en curso para este pedido. Espera a que Flow lo resuelva." };
  const max = refundableAmount(paid, refunds);
  if (max <= 0) return { ok: false, message: "Este pedido ya no tiene saldo por reembolsar." };
  if (amount > max) return { ok: false, message: `El monto supera lo que queda por reembolsar (máximo $${max.toLocaleString("es-CL")}).` };
  return { ok: true };
}

/** refundCommerceOrder único y corto (≤ 45): R<número de pedido>-<marca de tiempo base 36>. */
export const refundCommerceOrder = (orderNumber: number, now = Date.now()) => `R${orderNumber}-${now.toString(36)}`;
