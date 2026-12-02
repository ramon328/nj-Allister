import { countOrdersByStatus, listOrders, salesSummary } from "@/features/orders/queries";
import { ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { createClient } from "@/lib/supabase/server";
import { formatCLP, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui";
import { flowConfigured, flowEnvironment } from "@/lib/payments/flow";
import { getEncryptedRefreshToken, getMailSettings } from "@/features/mail/settings";
import { activeTransportKind } from "@/features/mail/send";

export default async function AdminHome() {
  const [mailSettings, mailToken] = await Promise.all([getMailSettings(), getEncryptedRefreshToken()]);
  const supabase = await createClient();
  const [counts, sales, recent, { count: products }, { count: lowStock }] = await Promise.all([
    countOrdersByStatus(),
    salesSummary(30),
    listOrders(),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("active", true),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("active", true).lte("stock", 2),
  ]);
  return (
    <div className="stack">
      <div className="apage-head">
        <h1 className="h2">Resumen</h1>
        <a href="/admin/contenido/editor" className="btn btn--dark btn--sm" data-testid="customize-store"><span>Personalizar tienda</span></a>
      </div>
      <div className="kpis">
        <div className="kpi"><span>Ventas 30 días</span><strong>{formatCLP(sales.revenue)}</strong><small>{sales.orders} {sales.orders === 1 ? "pedido pagado" : "pedidos pagados"}</small></div>
        <div className="kpi"><span>Pendientes de pago</span><strong>{counts.pending}</strong><small>se cancelan solos a las 48 h</small></div>
        <div className="kpi"><span>Por preparar / enviar</span><strong>{counts.paid + counts.preparing}</strong><small>{counts.shipped} {counts.shipped === 1 ? "enviado" : "enviados"}</small></div>
        <div className="kpi"><span>Productos activos</span><strong>{products ?? 0}</strong><small>{lowStock ?? 0} con stock ≤ 2</small></div>
      </div>
      {!flowConfigured() ? <div className="banner banner--warn"><strong>Pagos en línea desactivados.</strong> Flow no está configurado: faltan <code>FLOW_API_KEY</code> y <code>FLOW_SECRET_KEY</code>. Los clientes pueden crear pedidos, pero no pagarlos.</div> : null}
      <div className="apay-link">
        <p><strong>Pagos con Flow</strong>{flowConfigured() ? <Badge tone={flowEnvironment() === "production" ? "ok" : "warn"}>{flowEnvironment() === "production" ? "Conectado · producción" : "Conectado · sandbox"}</Badge> : <Badge tone="bad">Sin configurar</Badge>}<small className="muted">Cobros, estado en Flow, conciliación y reembolsos.</small></p>
        <a href="/admin/pagos" className="link-underline">Ver pagos</a>
      </div>
      {activeTransportKind(mailSettings, Boolean(mailToken)) === null ? <div className="banner banner--info"><strong>Correos desactivados.</strong> Conecta la casilla de Google Workspace en <a href="/admin/correo" className="link-underline">Correo</a> para enviar las confirmaciones de pedidos.</div> : null}
      <h2 className="h3">Últimos pedidos</h2>
      <div className="atable-wrap"><table className="atable">
        <thead><tr><th>#</th><th>Fecha</th><th>Cliente</th><th className="num">Total</th><th>Estado</th></tr></thead>
        <tbody>
          {recent.slice(0, 15).map((o) => (
            <tr key={o.id}>
              <td><a href={`/admin/pedidos/${o.id}`} className="link-underline">#{o.number}</a></td>
              <td className="nowrap">{formatDateTime(o.created_at)}</td>
              <td>{o.guest_name}<br /><small>{o.guest_email}</small></td>
              <td className="num">{formatCLP(o.total_clp)}</td>
              <td><Badge tone={ORDER_STATUS_LABEL[o.status].tone}>{ORDER_STATUS_LABEL[o.status].label}</Badge></td>
            </tr>
          ))}
          {recent.length === 0 ? <tr><td colSpan={5} className="atable__empty">Aún no hay pedidos.</td></tr> : null}
        </tbody>
      </table></div>
    </div>
  );
}
