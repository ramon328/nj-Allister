import { mpAccount, mpConfigured, mpSearchPayments } from "@/lib/payments/mercadopago";
import { formatCLP, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui";
import { publicEnv } from "@/lib/env";

type Tone = "neutral" | "ok" | "warn" | "bad" | "info";

// Estados de pago de Mercado Pago → etiqueta en español y tono del badge.
const MP_STATUS: Record<string, { label: string; tone: Tone }> = {
  approved: { label: "Aprobado", tone: "ok" },
  authorized: { label: "Autorizado", tone: "info" },
  pending: { label: "Pendiente", tone: "warn" },
  in_process: { label: "En revisión", tone: "warn" },
  in_mediation: { label: "En disputa", tone: "warn" },
  rejected: { label: "Rechazado", tone: "bad" },
  cancelled: { label: "Cancelado", tone: "bad" },
  refunded: { label: "Reembolsado", tone: "neutral" },
  charged_back: { label: "Contracargo", tone: "bad" },
};

export default async function MercadoPagoPage() {
  const configured = mpConfigured();
  const [account, payments] = configured ? await Promise.all([mpAccount(), mpSearchPayments({ limit: 50, days: 60 })]) : [null, null];
  return (
    <div className="stack">
      <div>
        <h1 className="h2">Mercado Pago (histórico)</h1>
        <p className="muted">Los pagos nuevos se cobran con Flow. Esta página solo consulta pedidos antiguos pagados con Mercado Pago (pagos y reembolsos).</p>
      </div>
      {!configured ? (
        <div className="banner banner--info">
          <strong>Sin conexión con Mercado Pago.</strong> Para consultar pagos antiguos o reembolsarlos, define <code>MP_ACCESS_TOKEN</code> (Access Token de producción) en las variables de entorno y vuelve a desplegar. No es necesario para cobrar: la tienda usa Flow.
        </div>
      ) : null}
      {account ? <div className="kpis"><div className="kpi"><span>Cuenta</span><strong>{account.nickname}</strong><small>{account.email} · {account.site_id}{account.nickname.startsWith("TEST") ? " · credenciales de prueba" : ""}</small></div><div className="kpi"><span>Webhook</span><strong>{process.env.MP_WEBHOOK_SECRET ? "Firma configurada" : "Sin clave secreta"}</strong><small>{publicEnv.siteUrl}/api/webhooks/mercadopago</small></div></div> : null}
      {configured && !payments ? <div className="banner banner--error" role="alert">No se pudo consultar Mercado Pago. Revisa el Access Token o intenta más tarde.</div> : null}
      {payments ? (
        <>
          <h2 className="h3">Pagos de los últimos 60 días</h2>
          <div className="atable-wrap"><table className="atable">
            <thead><tr><th>Pago</th><th>Fecha</th><th>Estado</th><th className="num">Monto</th><th>Medio</th><th>Pedido</th></tr></thead>
            <tbody>
              {payments.results.map((p) => {
                const st = MP_STATUS[p.status] ?? { label: p.status, tone: "neutral" as const };
                return (
                  <tr key={p.id}>
                    <td className="nowrap">{p.id}</td>
                    <td className="nowrap">{formatDateTime(p.date_created)}</td>
                    <td><Badge tone={st.tone}>{st.label}</Badge>{p.status_detail ? <><br /><small>{p.status_detail}</small></> : null}</td>
                    <td className="num">{formatCLP(p.transaction_amount)}</td>
                    <td>{p.payment_method_id}{p.installments && p.installments > 1 ? <><br /><small>{p.installments} cuotas</small></> : null}</td>
                    <td>{p.external_reference ? <a href={`/admin/pedidos/${p.external_reference}`} className="link-underline">Ver pedido</a> : "—"}</td>
                  </tr>
                );
              })}
              {payments.results.length === 0 ? <tr><td colSpan={6} className="atable__empty">Sin pagos de Mercado Pago en los últimos 60 días.</td></tr> : null}
            </tbody>
          </table></div>
        </>
      ) : null}
    </div>
  );
}
