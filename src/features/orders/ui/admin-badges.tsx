import { Badge } from "@/components/ui";
import type { OrderView } from "@/lib/supabase/database.types";

/* Estado de pago y de preparación por separado, como en Shopify. */
type Tone = "neutral" | "ok" | "warn" | "bad" | "info";

export function paymentStatus(o: Pick<OrderView, "status" | "paid_at" | "payment_state">): { label: string; tone: Tone } {
  if (o.paid_at || ["paid", "preparing", "shipped", "delivered"].includes(o.status)) return { label: "Pagado", tone: "ok" };
  if (o.status === "cancelled") return { label: "Sin cobrar", tone: "neutral" };
  if (o.payment_state === "processing") return { label: "En revisión", tone: "info" };
  return { label: "Pendiente", tone: "warn" };
}

export function fulfillmentStatus(o: Pick<OrderView, "status">): { label: string; tone: Tone } {
  switch (o.status) {
    case "paid": return { label: "Sin preparar", tone: "warn" };
    case "preparing": return { label: "Preparando", tone: "info" };
    case "shipped": return { label: "Enviado", tone: "ok" };
    case "delivered": return { label: "Entregado", tone: "ok" };
    case "cancelled": return { label: "Cancelado", tone: "bad" };
    default: return { label: "Esperando pago", tone: "neutral" };
  }
}

export function PaymentBadge({ order }: { order: Pick<OrderView, "status" | "paid_at" | "payment_state"> }) {
  const p = paymentStatus(order);
  return <Badge tone={p.tone}>{p.label}</Badge>;
}
export function FulfillmentBadge({ order }: { order: Pick<OrderView, "status"> }) {
  const f = fulfillmentStatus(order);
  return <Badge tone={f.tone}>{f.label}</Badge>;
}
