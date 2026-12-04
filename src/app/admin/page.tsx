import Link from "next/link";
import { countOrdersByStatus, listOrders } from "@/features/orders/queries";
import { createClient } from "@/lib/supabase/server";
import { formatCLP, formatDateTime } from "@/lib/format";
import { flowConfigured } from "@/lib/payments/flow";
import { getEncryptedRefreshToken, getMailSettings } from "@/features/mail/settings";
import { activeTransportKind } from "@/features/mail/send";
import { getMetaConnection } from "@/features/meta/server";
import { getTikTokConnection } from "@/features/tiktok/server";
import { getGoogleConnection } from "@/features/google/server";
import { adminLoadTracking, getPixelConfig } from "@/features/channels/queries";
import { getAnalytics } from "@/features/analytics/queries";
import { getSessionProfile } from "@/lib/auth/session";
import { Card, EmptyState, PageHeader, btn } from "@/features/admin/ui/page";
import { Icon, type IconName } from "@/features/admin/ui/icons";
import { FulfillmentBadge, PaymentBadge } from "@/features/orders/ui/admin-badges";
import s from "@/features/admin/ui/home.module.css";

export const metadata = { title: "Inicio · Admin" };

type Step = { key: string; title: string; hint: string; href: string; done: boolean };

export default async function AdminHome() {
  const supabase = await createClient();
  const [me, counts, a30, recent, { count: lowStock }, mailSettings, mailToken, meta, tiktok, google, tracking, pixels] = await Promise.all([
    getSessionProfile(),
    countOrdersByStatus(),
    getAnalytics(30),
    listOrders(),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("active", true).lte("stock", 2),
    getMailSettings(),
    getEncryptedRefreshToken(),
    getMetaConnection().catch(() => ({ conn: null })),
    getTikTokConnection().catch(() => ({ conn: null })),
    getGoogleConnection().catch(() => ({ conn: null })),
    adminLoadTracking(),
    getPixelConfig(),
  ]);
  const toFulfil = counts.paid + counts.preparing;
  const mailOn = activeTransportKind(mailSettings, Boolean(mailToken)) !== null;
  const t = tracking.settings;
  const steps: Step[] = [
    { key: "pagos", title: "Activar pagos con Flow", hint: "Para cobrar en línea con tarjeta y transferencia.", href: "/admin/pagos", done: flowConfigured() },
    { key: "gmail", title: "Conectar Gmail de la tienda", hint: "Envía confirmaciones de pedido desde tu casilla.", href: "/admin/correo", done: mailOn },
    { key: "meta", title: "Conectar Meta (Facebook e Instagram)", hint: "Anuncios, Instagram y catálogo.", href: "/admin/canales/meta", done: Boolean(meta.conn?.hasToken && !meta.conn.needs_reconnect) },
    { key: "tiktok", title: "Conectar TikTok", hint: "TikTok Ads y perfil de la tienda.", href: "/admin/canales/tiktok", done: Boolean(tiktok.conn && (tiktok.conn.hasAdsToken || tiktok.conn.hasAccountToken)) },
    { key: "google", title: "Conectar Google Merchant Center", hint: "Tus productos en Google Shopping.", href: "/admin/canales/google", done: Boolean(google.conn?.hasToken && google.conn.datasource_id && !google.conn.needs_reconnect) },
    { key: "dominio", title: "Verificar el dominio", hint: "Meta, Google o TikTok confirman que la web es tuya.", href: "/admin/canales#seguimiento", done: Boolean(t.meta_domain_verification || t.google_site_verification || t.tiktok_site_verification) },
    { key: "pixel", title: "Instalar el Pixel", hint: "Mide visitas y compras de tus anuncios.", href: "/admin/canales#seguimiento", done: Boolean(pixels.meta || pixels.tiktok || pixels.ga4) },
  ];
  const doneSteps = steps.filter((x) => x.done).length;
  const name = me?.full_name?.split(" ")[0];

  const tasks: Array<{ icon: IconName; text: React.ReactNode; href: string; warn?: boolean }> = [];
  if (toFulfil) tasks.push({ icon: "truck", warn: true, href: "/admin/pedidos?vista=sin-preparar", text: <><strong>{toFulfil} {toFulfil === 1 ? "pedido" : "pedidos"}</strong> por preparar y enviar</> });
  if (counts.pending) tasks.push({ icon: "card", href: "/admin/pedidos?vista=sin-pagar", text: <><strong>{counts.pending} {counts.pending === 1 ? "pedido" : "pedidos"}</strong> esperando pago (se cancelan solos a las 48 h)</> });
  if (lowStock) tasks.push({ icon: "box", warn: true, href: "/admin/productos/inventario", text: <><strong>{lowStock} {lowStock === 1 ? "producto" : "productos"}</strong> con 2 unidades o menos</> });
  if (!mailOn) tasks.push({ icon: "mail", warn: true, href: "/admin/correo", text: <><strong>Correos desactivados:</strong> conecta Gmail para enviar confirmaciones</> });

  // Guía de configuración: arriba mientras falten pasos (como Shopify); al completarla baja al final.
  const setupDone = doneSteps === steps.length;
  const setupCard = (
    <Card title="Configura tu tienda" id="configura">
      <div className={s.setupHead}>
        <span className={s.progress} role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneSteps} aria-label="Pasos completados"><span style={{ width: `${(doneSteps / steps.length) * 100}%` }} /></span>
        <span className={s.progressText}>{doneSteps} de {steps.length}</span>
      </div>
      <ol className={s.steps}>
        {steps.map((x) => (
          <li key={x.key} className={`${s.step} ${x.done ? s.done : ""}`}>
            <span className={s.mark} aria-hidden="true">{x.done ? <Icon name="check" /> : null}</span>
            <span><span className={s.stepTitle}>{x.title}</span><small>{x.done ? "Listo" : x.hint}</small></span>
            {x.done ? <span className="sr-only">Completado</span> : <Link href={x.href} className={btn.secondary} aria-label={`${x.title}: configurar`}>Configurar</Link>}
          </li>
        ))}
      </ol>
    </Card>
  );

  return (
    <div className={s.root}>
      <PageHeader
        title="Inicio"
        subtitle={name ? `Hola, ${name}. Esto es lo que pasa hoy en Allister.` : "Esto es lo que pasa hoy en Allister."}
        secondary={<a href="/" target="_blank" rel="noopener" className={btn.secondary}><Icon name="external" />Ver tienda</a>}
        primary={<a href="/admin/contenido/editor" className={btn.primary} data-testid="customize-store">Personalizar tienda</a>}
      />
      <section className={s.today} aria-label="Resumen de ventas">
        <div className={s.stat}><span>Ventas hoy</span><strong>{formatCLP(a30.today.sales)}</strong><small>{a30.today.orders} {a30.today.orders === 1 ? "pedido" : "pedidos"}</small></div>
        <Link href="/admin/analiticas" className={s.stat}><span>Ventas 30 días</span><strong>{formatCLP(a30.sales.value)}</strong><small>{a30.orders.value} {a30.orders.value === 1 ? "pedido pagado" : "pedidos pagados"}</small></Link>
        <Link href="/admin/pedidos?vista=sin-preparar" className={s.stat}><span>Por preparar</span><strong>{toFulfil}</strong><small>{counts.shipped} {counts.shipped === 1 ? "enviado" : "enviados"} en camino</small></Link>
        <Link href="/admin/analiticas" className={s.stat}><span>Ticket promedio 30 días</span><strong>{a30.aov.value ? formatCLP(a30.aov.value) : "—"}</strong><small>sobre {a30.orders.value} {a30.orders.value === 1 ? "pedido" : "pedidos"}</small></Link>
      </section>
      {/* Una sola columna centrada, como el Inicio de Shopify: guía de configuración, pendientes y feed. */}
      <div className={s.feed}>
        {setupDone ? null : setupCard}
        <Card title="Pendientes" id="pendientes">
          {tasks.length ? (
            <div className={s.tasks}>
              {tasks.map((x) => (
                <Link key={x.href + x.icon} href={x.href} className={`${s.task} ${x.warn ? s.taskWarn : ""}`}>
                  <span className={s.taskIcon}><Icon name={x.icon} /></span>
                  <span className={s.taskText}>{x.text}</span>
                  <Icon name="chevron" className={s.taskGo} />
                </Link>
              ))}
            </div>
          ) : <p className={s.allDone}>Todo al día: no hay pedidos por preparar ni alertas.</p>}
        </Card>
        <Card title="Últimos pedidos" id="ultimos" actions={<Link href="/admin/pedidos" className={btn.plain}>Ver todos</Link>} flush>
          {recent.length === 0 ? (
            <EmptyState compact title="Aún no hay pedidos">Comparte la tienda: los pedidos aparecen aquí al instante.</EmptyState>
          ) : (
            <div className="atable-wrap"><table className="atable">
              <thead><tr><th>Pedido</th><th>Fecha</th><th>Cliente</th><th className="num">Total</th><th>Pago</th><th>Preparación</th></tr></thead>
              <tbody>
                {recent.slice(0, 6).map((o) => (
                  <tr key={o.id}>
                    <td><Link href={`/admin/pedidos/${o.id}`} className="link-underline"><strong>#{o.number}</strong></Link></td>
                    <td className="nowrap">{formatDateTime(o.created_at)}</td>
                    <td>{o.guest_name}</td>
                    <td className="num">{formatCLP(o.total_clp)}</td>
                    <td><PaymentBadge order={o} /></td>
                    <td><FulfillmentBadge order={o} /></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>
        {setupDone ? setupCard : null}
        <Card title="Accesos rápidos" id="accesos">
          <div className={s.links}>
            <Link href="/admin/productos/nuevo" className={s.link}><Icon name="plus" />Nuevo producto</Link>
            <Link href="/admin/descuentos" className={s.link}><Icon name="discounts" />Crear descuento</Link>
            <Link href="/admin/productos/importar" className={s.link}><Icon name="products" />Importar</Link>
            <Link href="/admin/clientes" className={s.link}><Icon name="customers" />Clientes</Link>
            <Link href="/admin/analiticas" className={s.link}><Icon name="analytics" />Informes y estadísticas</Link>
            <Link href="/admin/pagos" className={s.link}><Icon name="card" />Pagos</Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
