import Link from "next/link";
import { Badge } from "@/components/ui";
import { getSessionProfile } from "@/lib/auth/session";
import { formatCLP, formatDateTime } from "@/lib/format";
import type { OrderStatus } from "@/lib/supabase/database.types";
import { ORDER_STATUSES, ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { PAGE_SIZE, flowKpis, listFlowPayments } from "@/features/payments/queries";
import { refundedTotal } from "@/features/payments/refunds";
import { FlowConnectionCard, FlowLiveCells, refundMax } from "@/features/payments/ui/flow-blocks";
import { RefundButton, SyncButton } from "@/features/payments/ui/payment-actions";
import { mpConfigured } from "@/lib/payments/mercadopago";

export const metadata = { title: "Pagos · Flow" };

type SP = Record<string, string | string[] | undefined>;
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default async function PagosPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const estado = str(sp.estado);
  const status = estado && ORDER_STATUSES.includes(estado as OrderStatus) ? (estado as OrderStatus) : undefined;
  const from = DAY.test(str(sp.desde) ?? "") ? str(sp.desde) : undefined;
  const to = DAY.test(str(sp.hasta) ?? "") ? str(sp.hasta) : undefined;
  const q = str(sp.q)?.trim().slice(0, 60) || undefined;
  const page = Math.max(1, Math.min(500, Number.parseInt(str(sp.p) ?? "1", 10) || 1));

  const [me, kpis, list] = await Promise.all([getSessionProfile(), flowKpis(), listFlowPayments({ status, from, to, q, page })]);
  const superadmin = me?.role === "superadmin";
  const pages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
  const filtered = Boolean(status || from || to || q);
  const rate = kpis.created30 ? Math.round((kpis.paid30 / kpis.created30) * 100) : null;

  const href = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const all = { estado: status, desde: from, hasta: to, q, p: page, ...over };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== "" && !(k === "p" && v === 1)) p.set(k, String(v));
    const s = p.toString();
    return s ? `/admin/pagos?${s}` : "/admin/pagos";
  };

  return (
    <div className="stack">
      <div>
        <h1 className="h2">Pagos · Flow</h1>
        <p className="muted">Cobros de la tienda en Flow: estado en vivo, conciliación y reembolsos.</p>
      </div>

      <FlowConnectionCard />

      <section className="paycard" aria-labelledby="mp-card-title">
        <div className="paycard__head">
          <div>
            <h2 className="h4" id="mp-card-title">Mercado Pago {mpConfigured() ? <Badge tone="ok">Conectado</Badge> : <Badge tone="warn">Sin conectar</Badge>}</h2>
            <p className="muted">{mpConfigured() ? "Los clientes pueden elegir pagar con Mercado Pago (tarjetas, cuotas o saldo) además de Webpay." : "Segunda forma de pago opcional. Cuando se conecte, el cliente podrá elegir Mercado Pago además de Webpay."}</p>
          </div>
          <Link href="/admin/mercadopago" className="btn btn--ghost btn--sm"><span>Ver pagos de Mercado Pago</span></Link>
        </div>
      </section>

      <div className="kpis" aria-label="Indicadores de pagos">
        <div className="kpi"><span>Cobrado hoy</span><strong>{formatCLP(kpis.today.amount)}</strong><small>{kpis.today.count} {kpis.today.count === 1 ? "pago" : "pagos"}</small></div>
        <div className="kpi"><span>Últimos 7 días</span><strong>{formatCLP(kpis.week.amount)}</strong><small>{kpis.week.count} {kpis.week.count === 1 ? "pago" : "pagos"}</small></div>
        <div className="kpi"><span>Últimos 30 días</span><strong>{formatCLP(kpis.month.amount)}</strong><small>{kpis.month.count} {kpis.month.count === 1 ? "pago" : "pagos"}{kpis.refunded30 ? ` · ${formatCLP(kpis.refunded30)} reembolsado` : ""}</small></div>
        <div className="kpi"><span>Tasa de pago 30 días</span><strong>{rate === null ? "—" : `${rate}%`}</strong><small>{kpis.paid30} de {kpis.created30} pedidos · {kpis.pending} {kpis.pending === 1 ? "pendiente" : "pendientes"} de pago</small></div>
      </div>

      <h2 className="h3">Pagos</h2>
      <form action="/admin/pagos" className="payfilters" role="search" aria-label="Filtrar pagos">
        <div className="field-group">
          <label htmlFor="pf-estado" className="field-label">Estado del pedido</label>
          <select id="pf-estado" name="estado" defaultValue={status ?? ""} className="input input--select input--sm">
            <option value="">Todos</option>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{ORDER_STATUS_LABEL[s].label}</option>)}
          </select>
        </div>
        <div className="field-group"><label htmlFor="pf-desde" className="field-label">Desde</label><input id="pf-desde" type="date" name="desde" defaultValue={from ?? ""} className="input input--sm" /></div>
        <div className="field-group"><label htmlFor="pf-hasta" className="field-label">Hasta</label><input id="pf-hasta" type="date" name="hasta" defaultValue={to ?? ""} className="input input--sm" /></div>
        <div className="field-group payfilters__q"><label htmlFor="pf-q" className="field-label">N° o correo</label><input id="pf-q" type="search" name="q" defaultValue={q ?? ""} placeholder="1024 o cliente@correo.cl" className="input input--sm" /></div>
        <div className="payfilters__go">
          <button type="submit" className="chip chip--sm is-on">Filtrar</button>
          {filtered ? <Link href="/admin/pagos" className="chip chip--sm chip--ghost">Limpiar</Link> : null}
        </div>
      </form>

      <div className="atable-wrap"><table className="atable atable--pay">
        <caption className="sr-only">Pagos con Flow, del más reciente al más antiguo</caption>
        <thead><tr><th>Pedido</th><th>Fecha</th><th>Cliente</th><th className="num">Monto</th><th>Estado</th><th>En Flow</th><th>Medio</th><th>N° Flow</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>
          {list.rows.map((o) => {
            const refunded = refundedTotal(o.refunds);
            const max = superadmin ? refundMax(o, o.refunds) : 0;
            return (
              <tr key={o.id}>
                <td><a href={`/admin/pedidos/${o.id}`} className="link-underline">#{o.number}</a></td>
                <td className="nowrap">{formatDateTime(o.created_at)}{o.paid_at ? <><br /><small>pagado {formatDateTime(o.paid_at)}</small></> : null}</td>
                <td>{o.guest_name}<br /><small>{o.guest_email}</small></td>
                <td className="num">{formatCLP(o.payment_amount_clp ?? o.total_clp)}{refunded ? <><br /><small>−{formatCLP(refunded)} reemb.</small></> : null}</td>
                <td><Badge tone={ORDER_STATUS_LABEL[o.status].tone}>{ORDER_STATUS_LABEL[o.status].label}</Badge>{o.payment_state === "processing" && o.status === "pending" ? <><br /><small>pago en revisión</small></> : null}</td>
                <FlowLiveCells order={o} />
                <td>
                  <div className="payrow__actions">
                    <a href={`/admin/pedidos/${o.id}`} className="link-underline" aria-label={`Ver pedido #${o.number}`}>Ver pedido</a>
                    <SyncButton orderId={o.id} number={o.number} />
                    {max > 0 ? <RefundButton orderId={o.id} number={o.number} max={max} email={o.guest_email} compact /> : null}
                  </div>
                </td>
              </tr>
            );
          })}
          {list.rows.length === 0 ? (
            <tr><td colSpan={9} className="atable__empty">
              {filtered ? <>No hay pagos con estos filtros. <Link href="/admin/pagos" className="link-underline">Ver todos</Link></> : "Aún no hay pedidos cobrados con Flow. Aparecerán aquí cuando un cliente pague o inicie un pago."}
            </td></tr>
          ) : null}
        </tbody>
      </table></div>

      {pages > 1 ? (
        <nav className="pager" aria-label="Páginas de pagos">
          {page > 1 ? <Link href={href({ p: page - 1 })} className="chip chip--sm" rel="prev">← Anteriores</Link> : null}
          <span className="chip chip--sm chip--ghost" aria-current="page">Página {page} de {pages}</span>
          {page < pages ? <Link href={href({ p: page + 1 })} className="chip chip--sm" rel="next">Siguientes →</Link> : null}
        </nav>
      ) : null}
      <p className="muted">{list.total} {list.total === 1 ? "pago" : "pagos"}{filtered ? " con estos filtros" : ""}. El estado en Flow se consulta en vivo (se guarda 1 minuto); “Sincronizar” lo vuelve a consultar y concilia el pedido si el aviso de Flow no llegó.{superadmin ? "" : " Los reembolsos los hace un superadmin."}</p>

    </div>
  );
}
