"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin, assertSuperadmin, type SessionProfile } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { formatCLP } from "@/lib/format";
import type { FormState } from "@/lib/form-state";
import type { Json } from "@/lib/supabase/database.types";
import { reconcileOrderPayment } from "@/lib/payments/confirm";
import { createFlowRefund, flowConfigured } from "@/lib/payments/flow";
import { forgetFlowLive, getFlowLive } from "./live";
import { REFUNDABLE_ORDER_STATUSES, refundCommerceOrder, validateRefundAmount } from "./refunds";
import { refreshRefunds } from "./sync";

const orderId = z.string().uuid();

function revalidate(id: string) {
  revalidatePath("/admin/pagos");
  revalidatePath(`/admin/pedidos/${id}`);
  revalidatePath("/admin/pedidos");
}

/** "Sincronizar": concilia el pago con Flow (si sigue pendiente) y refresca reembolsos en curso. */
export async function syncFlowPayment(rawId: string): Promise<FormState> {
  await assertAdmin();
  const parsed = orderId.safeParse(rawId);
  if (!parsed.success) return { status: "error", message: "Pedido inválido." };
  const id = parsed.data;
  if (!flowConfigured()) return { status: "error", message: "Flow no está configurado." };
  const admin = createAdminClient();
  const { data: o } = await admin.from("orders").select("id, status, payment_method, payment_id, payment_url").eq("id", id).maybeSingle();
  if (!o || o.payment_method !== "flow") return { status: "error", message: "El pedido no se cobró con Flow." };
  forgetFlowLive(id);
  const result = await reconcileOrderPayment(id);
  const refundsChanged = await refreshRefunds(id);
  const live = await getFlowLive(o);
  revalidate(id);
  if (result === "paid") return { status: "success", message: "Flow confirmó el pago: el pedido quedó como pagado." };
  if (result === "processing") return { status: "success", message: "Flow tiene el pago en proceso (p. ej. transferencia). Se marcó como en revisión." };
  if (live.kind === "error") return { status: "error", message: "No se pudo consultar a Flow. Intenta de nuevo en un momento." };
  return { status: "success", message: refundsChanged ? `Sincronizado. ${refundsChanged === 1 ? "Un reembolso cambió" : `${refundsChanged} reembolsos cambiaron`} de estado.` : "Sincronizado: el pedido ya coincide con Flow." };
}

async function audit(me: SessionProfile, summary: string, args: Json, ok: boolean, result: Json) {
  const { error } = await createAdminClient().from("admin_audit_log").insert({ user_id: me.id, user_email: me.email, source: "panel", tool: "reembolso_flow", summary: summary.slice(0, 300), args, ok, result });
  if (error) console.error("[pagos] auditoría", error.message);
}

const refundInput = z.object({ orderId, amount: z.number().int().positive().max(100_000_000) });

/**
 * Reembolso en Flow (POST /refund/create). Solo superadmin.
 * 1) Verifica en Flow que el cobro esté pagado y el monto disponible.
 * 2) Reserva la solicitud en order_refunds (índice único: una en curso por pedido).
 * 3) Llama a Flow y guarda token y estado. El resultado final llega a /api/webhooks/flow-refund.
 */
export async function refundFlowPayment(rawId: string, rawAmount: number): Promise<FormState> {
  const me = await assertSuperadmin();
  const parsed = refundInput.safeParse({ orderId: rawId, amount: rawAmount });
  if (!parsed.success) return { status: "error", message: "Monto o pedido inválido." };
  const { orderId: id, amount } = parsed.data;
  if (!flowConfigured()) return { status: "error", message: "Flow no está configurado." };

  const admin = createAdminClient();
  const { data: allowed } = await admin.rpc("rate_allow", { p_key: `refund:${me.id}`, p_max: 5, p_window_min: 10, p_max_day: 30 });
  if (allowed !== true) return { status: "error", message: "Demasiados reembolsos seguidos. Espera unos minutos." };

  const { data: o } = await admin.from("orders").select("id, number, status, guest_email, payment_method, payment_id, payment_url, payment_amount_clp, total_clp, paid_at").eq("id", id).maybeSingle();
  if (!o || o.payment_method !== "flow") return { status: "error", message: "El pedido no se cobró con Flow." };
  if (!o.paid_at || !REFUNDABLE_ORDER_STATUSES.includes(o.status)) return { status: "error", message: "El pedido no tiene un pago confirmado." };

  // La verdad del cobro viene de Flow, no de nuestra base.
  forgetFlowLive(id);
  const live = await getFlowLive(o);
  if (live.kind !== "ok") return { status: "error", message: "No se pudo verificar el cobro en Flow. Intenta de nuevo." };
  if (live.pago.status !== 2) return { status: "error", message: "Flow no muestra este cobro como pagado: no se puede reembolsar." };
  const paid = Math.min(live.pago.amount, o.payment_amount_clp ?? live.pago.amount);

  const { data: prev } = await admin.from("order_refunds").select("status, amount_clp").eq("order_id", id);
  const check = validateRefundAmount(amount, paid, prev ?? []);
  if (!check.ok) return { status: "error", message: check.message };

  const commerceOrder = refundCommerceOrder(o.number);
  const { data: row, error: insErr } = await admin
    .from("order_refunds")
    .insert({ order_id: id, commerce_order: commerceOrder, amount_clp: amount, receiver_email: o.guest_email, actor_id: me.id, actor_email: me.email, status: "requested" })
    .select("id")
    .single();
  if (insErr || !row) return { status: "error", message: insErr?.code === "23505" ? "Ya hay un reembolso en curso para este pedido." : "No se pudo registrar el reembolso." };

  const r = await createFlowRefund({
    refundCommerceOrder: commerceOrder,
    receiverEmail: o.guest_email,
    amount,
    urlCallBack: `${publicEnv.siteUrl}/api/webhooks/flow-refund`,
    commerceTrxId: live.pago.commerceOrder,
    flowTrxId: String(live.pago.flowOrder),
  });
  const summary = `Reembolso Flow de ${formatCLP(amount)} del pedido #${o.number}`;
  if (!r.ok) {
    await admin.from("order_refunds").update({ status: "error", error: r.message.slice(0, 300) }).eq("id", row.id);
    await admin.from("order_events").insert({ order_id: id, from_status: null, to_status: o.status, actor_id: me.id, internal: true, note: `Reembolso Flow falló (${formatCLP(amount)}): ${r.message}` });
    await audit(me, summary, { pedido: o.number, monto_clp: amount }, false, { message: r.message });
    revalidate(id);
    return { status: "error", message: r.message };
  }
  await admin.from("order_refunds").update({ status: r.refund.status, flow_token: r.refund.token, flow_refund_order: r.refund.flowRefundOrder, fee_clp: r.refund.fee }).eq("id", row.id);
  await admin.from("order_events").insert({ order_id: id, from_status: null, to_status: o.status, actor_id: me.id, internal: true, note: `Reembolso Flow ${r.refund.flowRefundOrder} solicitado por ${formatCLP(amount)} (${me.email}).` });
  await audit(me, summary, { pedido: o.number, monto_clp: amount }, true, { message: "Solicitado a Flow", flow_refund_order: r.refund.flowRefundOrder, estado: r.refund.status });
  revalidate(id);
  return { status: "success", message: `Reembolso solicitado a Flow (N° ${r.refund.flowRefundOrder}). Flow le escribirá al cliente para depositarle.` };
}
