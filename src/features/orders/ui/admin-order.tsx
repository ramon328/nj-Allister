/* Piezas del detalle de pedido en el panel (layout Shopify: principal + tarjetas laterales). */
import Image from "next/image";
import { formatCLP, formatDateTime } from "@/lib/format";
import type { OrderEventRow, OrderItemRow, OrderView } from "@/lib/supabase/database.types";
import { discountLabel } from "@/features/promotions/labels";
import { ORDER_STATUS_LABEL } from "../schemas";
import { paymentStatus } from "./admin-badges";
import s from "./admin-order.module.css";

export function OrderItems({ order, items }: { order: OrderView; items: OrderItemRow[] }) {
  return (
    <ul className={s.items}>
      {items.map((i) => (
        <li key={i.id} className={s.item}>
          <span className={s.thumb}>
            {i.image_url ? <Image src={i.image_url} alt="" width={56} height={56} /> : null}
            <b aria-label={`${i.quantity} unidades`}>{i.quantity}</b>
          </span>
          <span className={s.itemText}>
            <a href={`/admin/productos/${i.product_id}`} className={s.itemName}>{i.name}</a>
            <small>{[i.sku, i.variant_label, ...(i.options ?? []).map((o) => `${o.name}: ${o.value}`)].filter(Boolean).join(" · ")}</small>
            {i.instructions ? <small className={s.itemNote}>Instrucciones: {i.instructions}</small> : null}
            {i.promo_free_units > 0 ? <small className={s.itemFree}>{i.promo_free_units} gratis{order.promotion_label ? ` · ${order.promotion_label}` : ""}</small> : null}
          </span>
          <span className={s.itemPrice}>{formatCLP(i.unit_price_clp)} × {i.quantity}</span>
          <span className={s.itemTotal}>{formatCLP(i.unit_price_clp * i.quantity)}</span>
        </li>
      ))}
    </ul>
  );
}

export function OrderTotals({ order }: { order: OrderView }) {
  const methodLabel = order.payment_method === "flow" ? "Flow" : order.payment_method === "mercadopago" ? "Mercado Pago" : null;
  const paid = paymentStatus(order).label === "Pagado";
  return (
    <dl className={s.totals}>
      <div><dt>Subtotal</dt><dd>{order.units} {order.units === 1 ? "artículo" : "artículos"}</dd><dd>{formatCLP(order.subtotal_clp)}</dd></div>
      {order.discount_clp > 0 ? <div><dt>Descuento</dt><dd>{discountLabel(order.promotion_label, order.promo_code) ?? ""}</dd><dd>−{formatCLP(order.discount_clp)}</dd></div> : null}
      <div><dt>Envío</dt><dd>{order.address?.comuna ?? ""}</dd><dd>{order.shipping_clp > 0 ? formatCLP(order.shipping_clp) : "Gratis"}</dd></div>
      <div className={s.totalRow}><dt>Total</dt><dd /><dd>{formatCLP(order.total_clp)}</dd></div>
      <div className={s.paidRow}>
        <dt>{paid ? "Pagado por el cliente" : "Pendiente de pago"}</dt>
        <dd>{order.paid_at ? [methodLabel, formatDateTime(order.paid_at)].filter(Boolean).join(" · ") : paid ? "Verificado a mano" : methodLabel ? `vía ${methodLabel}` : ""}</dd>
        <dd>{formatCLP(paid ? order.payment_amount_clp ?? order.total_clp : 0)}</dd>
      </div>
    </dl>
  );
}

/** Cronología (Shopify "Timeline"): cambios de estado, notas internas y alertas de pago, más reciente arriba. */
export function OrderTimeline({ order, events }: { order: OrderView; events: OrderEventRow[] }) {
  const items = [...events].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <ol className={s.timeline}>
      {items.map((e) => {
        const alert = e.internal && e.note?.startsWith("⚠");
        const title = e.internal
          ? alert ? "Alerta de pago" : "Nota interna de pago"
          : e.from_status ? `${ORDER_STATUS_LABEL[e.from_status].label} → ${ORDER_STATUS_LABEL[e.to_status].label}` : `Pedido creado · ${ORDER_STATUS_LABEL[e.to_status].label}`;
        return (
          <li key={e.id} className={`${s.event} ${alert ? s.eventAlert : e.internal ? s.eventInternal : ""}`}>
            <span className={s.eventDot} aria-hidden="true" />
            <div className={s.eventBody}>
              <p className={s.eventTitle}>{title}</p>
              {e.note ? <p className={s.eventNote}>{alert ? e.note.replace(/^⚠\s*/, "") : e.note}</p> : null}
            </div>
            <time className={s.eventTime} dateTime={e.created_at}>{formatDateTime(e.created_at)}</time>
          </li>
        );
      })}
      {items.length === 0 ? (
        <li className={s.event}><span className={s.eventDot} aria-hidden="true" /><div className={s.eventBody}><p className={s.eventTitle}>Pedido creado</p></div><time className={s.eventTime} dateTime={order.created_at}>{formatDateTime(order.created_at)}</time></li>
      ) : null}
    </ol>
  );
}

export function CustomerBlock({ order, customerHref, customerOrders }: { order: OrderView; customerHref: string; customerOrders: number }) {
  const a = order.address;
  const phoneDigits = order.guest_phone.replace(/\D/g, "");
  return (
    <div className={s.cust}>
      <div>
        <a href={customerHref} className={s.custName}>{order.guest_name}</a>
        <p className={s.muted}>{customerOrders} {customerOrders === 1 ? "pedido" : "pedidos"}</p>
      </div>
      <div>
        <h3 className={s.subhead}>Contacto</h3>
        <p><a href={`mailto:${order.guest_email}`} className="link-underline">{order.guest_email}</a></p>
        <p><a href={`tel:+${phoneDigits}`} className="link-underline">{order.guest_phone}</a>{phoneDigits.length >= 8 ? <> · <a href={`https://wa.me/${phoneDigits}`} target="_blank" rel="noopener" className="link-underline">WhatsApp</a></> : null}</p>
      </div>
      <div>
        <h3 className={s.subhead}>Dirección de envío</h3>
        <address className={s.addr}>{order.guest_name}<br />{a.street} {a.number}{a.apartment ? `, ${a.apartment}` : ""}<br />{a.comuna}, {a.city}<br />{a.region}{a.postal_code ? ` · ${a.postal_code}` : ""}</address>
      </div>
      {order.notes ? <div><h3 className={s.subhead}>Indicaciones del cliente</h3><p>{order.notes}</p></div> : null}
    </div>
  );
}
