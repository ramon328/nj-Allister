import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getOrderAdmin } from "@/features/orders/queries";
import { ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { AdminOrderForm } from "@/features/admin/ui/forms";
import { OrderSummary } from "@/features/orders/ui/order-view";
import { getSessionProfile } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui";
import { refundsFor } from "@/features/payments/queries";
import { FlowPaymentPanel } from "@/features/payments/ui/flow-blocks";
import { getOrderAttribution } from "@/features/channels/queries";
import { OrderAttribution } from "@/features/channels/ui/order-attribution";

export default async function AdminOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const [detail, me, attribution] = await Promise.all([getOrderAdmin(id), getSessionProfile(), getOrderAttribution(id)]);
  if (!detail) notFound();
  const { order: o, items, events } = detail;
  const internal = events.filter((e) => e.internal);
  // Alertas = anomalías del cobro (⚠); el resto son notas internas (p. ej. reembolsos).
  const alerts = internal.filter((e) => e.note?.startsWith("⚠"));
  const notes = internal.filter((e) => !e.note?.startsWith("⚠"));
  const isFlow = o.payment_method === "flow" && Boolean(o.payment_id || o.payment_url);
  const refunds = isFlow ? (await refundsFor([o.id])).get(o.id) ?? [] : [];
  return (
    <div className="stack">
      <div className="order__head">
        <div><Link href="/admin/pedidos" className="link-underline">← Pedidos</Link><h1 className="h2">Pedido #{o.number}</h1><p className="muted">{formatDateTime(o.created_at)} · {o.guest_phone} · {o.guest_email}</p></div>
        <Badge tone={ORDER_STATUS_LABEL[o.status].tone}>{ORDER_STATUS_LABEL[o.status].label}</Badge>
      </div>
      {alerts.length > 0 ? <div className="banner banner--warn"><strong>Alertas de pago:</strong><ul>{alerts.map((e) => <li key={e.id}>{formatDateTime(e.created_at)} · {e.note}</li>)}</ul></div> : null}
      {isFlow ? <FlowPaymentPanel order={o} refunds={refunds} superadmin={me?.role === "superadmin"} /> : null}
      {notes.length > 0 ? <details className="acollapse"><summary>Registro interno de pagos ({notes.length})</summary><ul className="internal-notes">{notes.map((e) => <li key={e.id}>{formatDateTime(e.created_at)} · {e.note}</li>)}</ul></details> : null}
      <OrderAttribution data={attribution} />
      <div className="admin__two">
        <OrderSummary order={o} items={items} events={events.filter((e) => !e.internal)} />
        <AdminOrderForm order={o} superadmin={me?.role === "superadmin"} />
      </div>
      {o.payment_url && o.status === "pending" ? <p className="muted">Link de pago vigente: <a href={o.payment_url} className="link-underline" target="_blank" rel="noopener">abrir en {o.payment_method === "flow" ? "Flow" : "Mercado Pago"}</a> · Enlace del cliente: <code>/pedido/{o.id}?k={o.guest_token}</code></p> : null}
    </div>
  );
}
