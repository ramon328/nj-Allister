import "server-only";
import { Suspense } from "react";
import { Badge } from "@/components/ui";
import { formatCLP, formatDateTime } from "@/lib/format";
import { publicEnv } from "@/lib/env";
import { checkFlowConnection, flowConfigured, flowEnvironment } from "@/lib/payments/flow";
import type { OrderRefundRow, OrderRow } from "@/lib/supabase/database.types";
import { FLOW_STATUS_LABEL, flowMedia, getFlowLive, type FlowLive } from "../live";
import { REFUND_STATUS_LABEL, REFUNDABLE_ORDER_STATUSES, hasRefundInFlight, refundableAmount } from "../refunds";
import { CopyField, RefundButton, SyncButton } from "./payment-actions";

export const FLOW_DASHBOARD_URL = "https://www.flow.cl/app/web/login.php";

export const flowUrls = () => ({
  webhook: `${publicEnv.siteUrl}/api/webhooks/flow`,
  retorno: `${publicEnv.siteUrl}/api/flow/retorno`,
  reembolsos: `${publicEnv.siteUrl}/api/webhooks/flow-refund`,
});

/* ----------------------------- Conexión ----------------------------- */

async function LiveCheck() {
  const h = await checkFlowConnection();
  if (h.state === "ok") return <Badge tone="ok">Credenciales válidas</Badge>;
  if (h.state === "bad_credentials") return <><Badge tone="bad">Credenciales rechazadas</Badge><small>Flow respondió: {h.detail}. Revisa FLOW_API_KEY y FLOW_SECRET_KEY.</small></>;
  if (h.state === "unreachable") return <><Badge tone="warn">Sin respuesta de Flow</Badge><small>{h.detail}. Reintenta en un momento.</small></>;
  return <Badge tone="bad">Sin configurar</Badge>;
}

export function FlowConnectionCard() {
  const configured = flowConfigured();
  const env = flowEnvironment();
  const urls = flowUrls();
  const local = !urls.webhook.startsWith("https://");
  return (
    <section className="paycard" aria-labelledby="paycard-title">
      <div className="paycard__head">
        <div>
          <h2 className="h4" id="paycard-title">Conexión con Flow</h2>
          <p className="muted">Flow cobra con Webpay, tarjetas, transferencia y otros medios. La tienda confirma cada pago consultando a Flow, nunca con datos del navegador.</p>
        </div>
        <a href={FLOW_DASHBOARD_URL} target="_blank" rel="noopener noreferrer" className="btn btn--ghost btn--sm"><span>Abrir panel de Flow</span><i className="btn__icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M8 7h9v9" /></svg></i></a>
      </div>
      <dl className="paycard__facts">
        <div><dt>Credenciales</dt><dd>{configured ? <Badge tone="ok">Configuradas</Badge> : <><Badge tone="bad">Faltan</Badge><small>Define FLOW_API_KEY y FLOW_SECRET_KEY y vuelve a desplegar.</small></>}</dd></div>
        <div><dt>Ambiente</dt><dd>{env === "production" ? <Badge tone="info">Producción</Badge> : <Badge tone="warn">Sandbox (pruebas)</Badge>}</dd></div>
        <div><dt>Prueba en vivo</dt><dd className="paycard__live">{configured ? <Suspense fallback={<span className="skel skel--tag" aria-label="Consultando a Flow…" />}><LiveCheck /></Suspense> : <Badge>No aplica</Badge>}</dd></div>
      </dl>
      <details className="techinfo">
        <summary>Detalles técnicos (para soporte)</summary>
      <div className="paycard__urls">
        <CopyField label="URL de confirmación (webhook)" value={urls.webhook} />
        <CopyField label="URL de retorno" value={urls.retorno} />
        <CopyField label="URL de aviso de reembolsos" value={urls.reembolsos} />
      </div>
      {local ? <p className="muted paycard__note">Estas URL apuntan a {publicEnv.siteUrl}: Flow no puede avisar a una dirección local. En producción deben empezar con https://.</p> : null}
      </details>
    </section>
  );
}

/* --------------------------- Estado en vivo --------------------------- */

type LiveOrder = Pick<OrderRow, "id" | "payment_id" | "payment_url">;

function liveBadge(live: FlowLive) {
  if (live.kind === "ok") {
    const st = FLOW_STATUS_LABEL[live.pago.status];
    return <Badge tone={st.tone}>{st.label}</Badge>;
  }
  if (live.kind === "not_found") return <Badge>No encontrado</Badge>;
  if (live.kind === "not_configured") return <Badge>Sin conexión</Badge>;
  return <><Badge tone="warn">Sin respuesta</Badge><br /><small>reintenta con Sincronizar</small></>;
}

/** Tres celdas de la tabla (estado en Flow, medio, N° Flow) con datos consultados a Flow. */
async function LiveCells({ order }: { order: LiveOrder }) {
  const live = await getFlowLive(order);
  const pago = live.kind === "ok" ? live.pago : null;
  return (
    <>
      <td>{liveBadge(live)}</td>
      <td>{pago ? flowMedia(pago) ?? "—" : "—"}{pago?.paymentData?.fee ? <><br /><small>comisión {formatCLP(pago.paymentData.fee)}</small></> : null}</td>
      <td className="nowrap">{pago?.flowOrder ?? order.payment_id ?? "—"}</td>
    </>
  );
}

export function FlowLiveCells({ order }: { order: LiveOrder }) {
  return (
    <Suspense fallback={<><td><span className="skel skel--tag" aria-label="Consultando a Flow…" /></td><td><span className="skel" aria-hidden="true" /></td><td className="nowrap">{order.payment_id ?? "—"}</td></>}>
      <LiveCells order={order} />
    </Suspense>
  );
}

/* ------------------------- Bloque en el pedido ------------------------- */

type PanelOrder = Pick<OrderRow, "id" | "number" | "status" | "guest_email" | "payment_id" | "payment_url" | "payment_amount_clp" | "total_clp" | "paid_at">;

async function PanelLive({ order }: { order: PanelOrder }) {
  const live = await getFlowLive(order);
  const pago = live.kind === "ok" ? live.pago : null;
  return (
    <dl className="paypanel__facts">
      <div><dt>Estado en Flow</dt><dd>{liveBadge(live)}</dd></div>
      <div><dt>N° Flow</dt><dd>{pago?.flowOrder ?? order.payment_id ?? "—"}</dd></div>
      <div><dt>Medio</dt><dd>{pago ? flowMedia(pago) ?? "—" : "—"}</dd></div>
      <div><dt>Monto en Flow</dt><dd>{pago ? formatCLP(pago.amount) : "—"}{pago?.paymentData?.fee ? <small> · comisión {formatCLP(pago.paymentData.fee)}</small> : null}</dd></div>
      {pago?.paymentData?.date ? <div><dt>Pagado en Flow</dt><dd>{pago.paymentData.date}</dd></div> : null}
    </dl>
  );
}

export function RefundList({ refunds }: { refunds: OrderRefundRow[] }) {
  if (refunds.length === 0) return null;
  return (
    <ul className="paypanel__refunds">
      {refunds.map((r) => (
        <li key={r.id}>
          <span>{formatCLP(r.amount_clp)} · {formatDateTime(r.created_at)}{r.flow_refund_order ? ` · N° ${r.flow_refund_order}` : ""}</span>
          <Badge tone={REFUND_STATUS_LABEL[r.status].tone}>{REFUND_STATUS_LABEL[r.status].label}</Badge>
          {r.error ? <small className="danger">{r.error}</small> : null}
        </li>
      ))}
    </ul>
  );
}

/** Puede reembolsarse (pagado, sin reembolso en curso y con saldo). La verificación real la hace el servidor. */
export function refundMax(order: Pick<OrderRow, "status" | "paid_at" | "payment_amount_clp" | "total_clp">, refunds: OrderRefundRow[]): number {
  if (!order.paid_at || !REFUNDABLE_ORDER_STATUSES.includes(order.status) || hasRefundInFlight(refunds)) return 0;
  return refundableAmount(order.payment_amount_clp ?? order.total_clp, refunds);
}

export function FlowPaymentPanel({ order, refunds, superadmin }: { order: PanelOrder; refunds: OrderRefundRow[]; superadmin: boolean }) {
  const max = refundMax(order, refunds);
  return (
    <section className="paypanel" aria-labelledby="paypanel-title">
      <div className="paypanel__head">
        <h2 className="h4" id="paypanel-title">Pago con Flow</h2>
        <a href={`/admin/pagos?q=${order.number}`} className="link-underline">Ver en Pagos</a>
      </div>
      <Suspense fallback={<p className="muted" aria-busy="true">Consultando a Flow…</p>}>
        <PanelLive order={order} />
      </Suspense>
      <RefundList refunds={refunds} />
      <div className="paypanel__actions">
        <SyncButton orderId={order.id} number={order.number} />
        {superadmin && max > 0 ? <RefundButton orderId={order.id} number={order.number} max={max} email={order.guest_email} /> : null}
      </div>
      {superadmin && max === 0 && order.paid_at && hasRefundInFlight(refunds) ? <p className="muted">Hay un reembolso en curso: Flow avisará cuando el cliente lo acepte.</p> : null}
    </section>
  );
}
