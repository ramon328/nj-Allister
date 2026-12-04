import { notFound } from "next/navigation";
import { z } from "zod";
import { getOrderAdmin } from "@/features/orders/queries";
import { AdminOrderForm } from "@/features/admin/ui/forms";
import { getSessionProfile } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { refundsFor } from "@/features/payments/queries";
import { FlowPaymentPanel } from "@/features/payments/ui/flow-blocks";
import { getOrderAttribution } from "@/features/channels/queries";
import { OrderAttribution } from "@/features/channels/ui/order-attribution";
import { Card, PageHeader, TwoCol, btn } from "@/features/admin/ui/page";
import { FulfillmentBadge, PaymentBadge, fulfillmentStatus, paymentStatus } from "@/features/orders/ui/admin-badges";
import { CustomerBlock, OrderItems, OrderTimeline, OrderTotals } from "@/features/orders/ui/admin-order";
import { FulfillmentActions } from "@/features/orders/ui/fulfillment-actions";
import { customerKey } from "@/features/customers/queries";
import { Icon } from "@/features/admin/ui/icons";
import os from "@/features/orders/ui/admin-order.module.css";

export default async function AdminOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const [detail, me, attribution] = await Promise.all([getOrderAdmin(id), getSessionProfile(), getOrderAttribution(id)]);
  if (!detail) notFound();
  const { order: o, items, events } = detail;
  const alerts = events.filter((e) => e.internal && e.note?.startsWith("⚠"));
  const isFlow = o.payment_method === "flow" && Boolean(o.payment_id || o.payment_url);
  const supabase = await createClient();
  const [refunds, { count: customerOrders }] = await Promise.all([
    isFlow ? refundsFor([o.id]).then((m) => m.get(o.id) ?? []) : Promise.resolve([]),
    supabase.from("orders").select("id", { count: "exact", head: true }).ilike("guest_email", o.guest_email.replace(/[\\%_]/g, (m) => `\\${m}`)),
  ]);
  const superadmin = me?.role === "superadmin";
  const f = fulfillmentStatus(o);

  return (
    <>
      <PageHeader
        title={`Pedido #${o.number}`}
        back={{ href: "/admin/pedidos", label: "Pedidos" }}
        meta={<><PaymentBadge order={o} /><FulfillmentBadge order={o} /></>}
        subtitle={`${formatDateTime(o.created_at)} · Tienda online`}
        secondary={<a href={`/admin/pedidos/${o.id}/albaran`} className={btn.secondary} target="_blank" rel="noopener"><Icon name="print" />Imprimir guía de despacho</a>}
        more={[
          { label: "Ver como cliente", href: `/pedido/${o.id}?k=${o.guest_token}`, icon: "external", external: true },
          { label: "Ver en Pagos", href: `/admin/pagos?q=${o.number}`, icon: "card" },
          { label: "Otros pedidos del cliente", href: `/admin/clientes/${customerKey(o.guest_email)}`, icon: "customers" },
        ]}
      />
      {alerts.length > 0 ? <div className={`banner banner--warn ${os.alerts}`}><strong>Alertas de pago:</strong><ul>{alerts.map((e) => <li key={e.id}>{formatDateTime(e.created_at)} · {e.note}</li>)}</ul></div> : null}
      <TwoCol
        main={
          <>
            <Card title={<span className={os.cardTitle}>{f.label}<small>{o.units} {o.units === 1 ? "artículo" : "artículos"}</small></span>} id="preparacion">
              <OrderItems order={o} items={items} />
              {o.tracking ? <p className={os.tracking}><strong>Seguimiento:</strong> {o.tracking}</p> : null}
              <FulfillmentActions order={o} />
            </Card>
            <Card title={{ Pagado: "Pagado", Anulado: "Pago anulado", "En revisión": "Pago en revisión", Pendiente: "Pago pendiente" }[paymentStatus(o).label] ?? "Pago"} id="pago">
              <OrderTotals order={o} />
              {o.payment_url && o.status === "pending" ? <p className="muted">Link de pago vigente: <a href={o.payment_url} className="link-underline" target="_blank" rel="noopener">abrir en {o.payment_method === "flow" ? "Flow" : "Mercado Pago"}</a></p> : null}
            </Card>
            {isFlow ? <FlowPaymentPanel order={o} refunds={refunds} superadmin={superadmin} /> : null}
            <Card title="Cronología" id="cronologia">
              <OrderTimeline order={o} events={events} />
            </Card>
          </>
        }
        side={
          <>
            <Card title="Cliente" id="cliente">
              <CustomerBlock order={o} customerHref={`/admin/clientes/${customerKey(o.guest_email)}`} customerOrders={customerOrders ?? 1} />
            </Card>
            <Card title="Estado y notas internas" id="gestion" className={os.formCard}>
              <AdminOrderForm order={o} superadmin={superadmin} />
            </Card>
            <OrderAttribution data={attribution} />
          </>
        }
      />
    </>
  );
}
