import Link from "next/link";
import type { Metadata } from "next";
import { getSessionProfile, isStaff } from "@/lib/auth/session";
import { formatCLP, formatDate } from "@/lib/format";
import { ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { getFavoriteIds, listMyOrders } from "@/features/account/queries";
import { AccountLogin, AccountShell } from "@/features/account/ui/account-shell";
import { SafeImage } from "@/features/catalog/ui/safe-image";
import { ArrowIcon, Badge } from "@/components/ui";

export const metadata: Metadata = { title: "Mis compras", robots: { index: false } };

const THUMBS = 4;

export default async function MisComprasPage() {
  const profile = await getSessionProfile();
  if (!profile || profile.disabled) return <AccountLogin next="/cuenta/compras" />;

  const [orders, favorites] = await Promise.all([listMyOrders(profile.id), getFavoriteIds(profile.id)]);
  const summary = { user: { name: profile.full_name, email: profile.email, isAdmin: isStaff(profile) }, favorites };

  return (
    <AccountShell profile={profile} summary={summary} active="compras" counts={{ compras: orders.length }}>
      {orders.length === 0 ? (
        <div className="empty acct-empty">
          <svg className="acct-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 8h14l-1 12H6L5 8z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>
          <h2 className="empty__title">Aún no tienes compras en esta cuenta.</h2>
          <p className="muted">Cuando compres con tu sesión iniciada, tus pedidos aparecerán aquí con su estado y seguimiento.</p>
          <a href="/coleccion" className="btn btn--dark"><span>Ver la colección</span><i className="btn__icon"><ArrowIcon /></i></a>
          <Link href="/pedido" className="link-underline">¿Compraste sin cuenta? Sigue tu pedido</Link>
        </div>
      ) : (
        <>
          <h2 className="sr-only">Historial de compras</h2>
          <ul className="orders-list">
            {orders.map((o) => {
              const s = ORDER_STATUS_LABEL[o.status];
              const extra = o.items.length - THUMBS;
              return (
                <li key={o.id}>
                  <a href={`/pedido/${o.id}`} className="order-row" aria-label={`Pedido #${o.number}, ${formatDate(o.created_at)}, ${s.label}, ${formatCLP(o.total_clp)}`}>
                    <div className="order-row__thumbs" aria-hidden="true">
                      {o.items.slice(0, THUMBS).map((it, i) => (
                        <span key={i} className="order-row__thumb">
                          {it.image_url ? <SafeImage src={it.image_url} alt="" width={96} height={96} sizes="56px" /> : <span className="img-ph" />}
                        </span>
                      ))}
                      {extra > 0 ? <span className="order-row__thumb order-row__more">+{extra}</span> : null}
                    </div>
                    <div className="order-row__main">
                      <p className="order-row__num">Pedido #{o.number}</p>
                      <p className="order-row__meta">
                        <time dateTime={o.created_at}>{formatDate(o.created_at)}</time>
                        <span aria-hidden="true">·</span>
                        {o.units} {o.units === 1 ? "producto" : "productos"}
                      </p>
                    </div>
                    <Badge tone={s.tone}>{s.label}</Badge>
                    <strong className="order-row__total">{formatCLP(o.total_clp)}</strong>
                    <span className="order-row__go"><span className="order-row__go-label">Ver detalle</span><ArrowIcon /></span>
                  </a>
                </li>
              );
            })}
          </ul>
          <p className="muted acct-note">¿No ves una compra? Las hechas sin iniciar sesión se siguen desde <Link href="/pedido" className="link-underline">Seguir pedido</Link>.</p>
        </>
      )}
    </AccountShell>
  );
}
