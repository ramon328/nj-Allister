import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatCLP } from "@/lib/format";
import { getFlowRefundStatus, type FlowRefundStatus } from "@/lib/payments/flow";
import { REFUND_IN_FLIGHT, REFUND_STATUS_LABEL } from "./refunds";

/**
 * Aplica un estado de reembolso leído de Flow (nunca datos del aviso entrante) a order_refunds
 * y deja constancia en el historial interno del pedido. Idempotente.
 */
export async function applyRefundStatus(st: FlowRefundStatus): Promise<"updated" | "unchanged" | "unknown"> {
  const admin = createAdminClient();
  const { data: r } = await admin.from("order_refunds").select("id, order_id, status, amount_clp").eq("flow_token", st.token).maybeSingle();
  if (!r) return "unknown";
  if (r.status === st.status) return "unchanged";
  await admin.from("order_refunds").update({ status: st.status, fee_clp: st.fee, flow_refund_order: st.flowRefundOrder }).eq("id", r.id);
  const { data: o } = await admin.from("orders").select("status").eq("id", r.order_id).maybeSingle();
  if (o) {
    await admin.from("order_events").insert({
      order_id: r.order_id,
      from_status: null,
      to_status: o.status,
      actor_id: null,
      internal: true,
      note: `Reembolso Flow ${st.flowRefundOrder} (${formatCLP(r.amount_clp)}): ${REFUND_STATUS_LABEL[st.status].label.toLowerCase()}.`,
    });
  }
  return "updated";
}

/** Consulta en Flow los reembolsos en curso de un pedido. Devuelve cuántos cambiaron. */
export async function refreshRefunds(orderId: string): Promise<number> {
  const { data } = await createAdminClient().from("order_refunds").select("flow_token").eq("order_id", orderId).in("status", REFUND_IN_FLIGHT).not("flow_token", "is", null);
  let changed = 0;
  for (const r of data ?? []) {
    const st = r.flow_token ? await getFlowRefundStatus(r.flow_token) : null;
    if (st && (await applyRefundStatus(st)) === "updated") changed++;
  }
  return changed;
}
