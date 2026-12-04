import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui";
import { emailFromKey, getCustomer, PAID_STATUSES } from "@/features/customers/queries";
import { CustomerNote } from "@/features/customers/ui/customer-note";
import { Card, EmptyState, PageHeader, TwoCol, btn } from "@/features/admin/ui/page";
import { FulfillmentBadge, PaymentBadge } from "@/features/orders/ui/admin-badges";
import { Icon } from "@/features/admin/ui/icons";
import { formatCLP, formatDate, formatDateTime } from "@/lib/format";
import s from "@/features/customers/ui/customers.module.css";

export const metadata = { title: "Cliente · Admin" };

export default async function CustomerPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const email = emailFromKey(key);
  if (!email) notFound();
  const c = await getCustomer(email);
  if (!c) notFound();
  const { summary: sum, orders, addresses, note } = c;
  const avg = sum.paidOrders ? Math.round(sum.spent / sum.paidOrders) : 0;
  const phoneDigits = (sum.phone ?? "").replace(/\D/g, "");
  const since = sum.firstOrderAt && (!sum.accountSince || sum.firstOrderAt < sum.accountSince) ? sum.firstOrderAt : sum.accountSince;
  return (
    <>
      <PageHeader
        title={sum.name || sum.email}
        back={{ href: "/admin/clientes", label: "Clientes" }}
        meta={<>{sum.hasAccount ? <Badge tone="info">Con cuenta</Badge> : <Badge>Invitado</Badge>}{sum.paidOrders > 1 ? <Badge tone="ok">Recurrente</Badge> : null}</>}
        subtitle={since ? `Cliente desde ${formatDate(since)}` : undefined}
        secondary={<a href={`mailto:${sum.email}`} className={btn.secondary}><Icon name="mail" />Escribir correo</a>}
      />
      <TwoCol
        main={
          <>
            <Card>
              <div className={s.stats}>
                <div className={s.stat}><span>Total gastado</span><strong>{formatCLP(sum.spent)}</strong></div>
                <div className={s.stat}><span>Pedidos pagados</span><strong>{sum.paidOrders}</strong></div>
                <div className={s.stat}><span>Ticket promedio</span><strong>{sum.paidOrders ? formatCLP(avg) : "—"}</strong></div>
                <div className={s.stat}><span>Último pedido</span><strong>{sum.lastOrderAt ? formatDate(sum.lastOrderAt) : "—"}</strong></div>
              </div>
            </Card>
            <Card title={`Pedidos (${orders.length})`} id="pedidos">
              {orders.length === 0 ? (
                <EmptyState compact title="Sin pedidos todavía">Creó su cuenta pero aún no compra.</EmptyState>
              ) : (
                <ol className={s.orders}>
                  {orders.map((o) => (
                    <li key={o.id} className={s.order}>
                      <div>
                        <p className={s.orderHead}><Link href={`/admin/pedidos/${o.id}`} className="link-underline">#{o.number}</Link><PaymentBadge order={o} /><FulfillmentBadge order={o} /></p>
                        <p className={s.orderMeta}>{formatDateTime(o.created_at)} · {o.units} {o.units === 1 ? "artículo" : "artículos"}{o.address?.comuna ? ` · ${o.address.comuna}` : ""}</p>
                      </div>
                      <p className={s.orderTotal}>{PAID_STATUSES.includes(o.status) ? formatCLP(o.total_clp) : <s>{formatCLP(o.total_clp)}</s>}</p>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </>
        }
        side={
          <>
            <Card title="Contacto">
              <div className={s.list}>
                <div>
                  <p className={s.name}>{sum.name}</p>
                  <p><a href={`mailto:${sum.email}`} className="link-underline">{sum.email}</a></p>
                  {sum.phone ? <p><a href={`tel:+${phoneDigits}`} className="link-underline">{sum.phone}</a>{phoneDigits.length >= 8 ? <> · <a href={`https://wa.me/${phoneDigits}`} target="_blank" rel="noopener" className="link-underline">WhatsApp</a></> : null}</p> : <p className={s.muted}>Sin teléfono</p>}
                </div>
                <p className={s.muted}>{sum.hasAccount ? `Cuenta creada el ${formatDate(sum.accountSince ?? "")}.` : "Compra como invitado (sin cuenta)."}</p>
              </div>
            </Card>
            <Card title="Direcciones">
              {addresses.length === 0 ? <p className={s.muted}>Sin direcciones: aún no tiene pedidos.</p> : (
                <div className={s.list}>
                  {addresses.map((a, i) => (
                    <address key={i}>{a.street} {a.number}{a.apartment ? `, ${a.apartment}` : ""}<br />{a.comuna}, {a.region}{a.postal_code ? ` · ${a.postal_code}` : ""}<br /><span className={s.muted}>{i === 0 ? "Última usada · " : ""}{a.uses} {a.uses === 1 ? "pedido" : "pedidos"}</span></address>
                  ))}
                </div>
              )}
            </Card>
            <Card title="Notas">
              <CustomerNote email={sum.email} note={note.text} updatedAt={note.updatedAt} />
            </Card>
          </>
        }
      />
    </>
  );
}
