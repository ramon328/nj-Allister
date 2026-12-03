"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatCLP, formatDateTime } from "@/lib/format";
import type { OrderView } from "@/lib/supabase/database.types";
import { BulkBar, Check, bulkStyles as b, useSelection } from "@/features/admin/ui/bulk";
import { useConfirm } from "@/features/admin/ui/confirm";
import { btn } from "@/features/admin/ui/page";
import { toast } from "@/features/admin/ui/toast";
import { ORDER_TRANSITIONS } from "../schemas";
import { bulkSetOrderStatus } from "../actions";
import { FulfillmentBadge, PaymentBadge } from "./admin-badges";

type Target = "preparing" | "shipped" | "delivered";
const TARGET_LABEL: Record<Target, { button: string; title: string; body: string }> = {
  preparing: { button: "Marcar como preparando", title: "¿Marcar como preparando?", body: "Se avisa por correo al cliente que su pedido se está preparando." },
  shipped: { button: "Marcar como enviado", title: "¿Marcar como enviado?", body: "Se envía el correo de despacho. Si necesitas número de seguimiento, agrégalo en cada pedido." },
  delivered: { button: "Marcar como entregado", title: "¿Marcar como entregado?", body: "El pedido queda cerrado como entregado." },
};

/** Tabla de pedidos con selección y acciones masivas (respeta las transiciones de estado). */
export function AdminOrdersTable({ orders, emptyNode }: { orders: OrderView[]; emptyNode: React.ReactNode }) {
  const router = useRouter();
  const sel = useSelection(orders.map((o) => o.id));
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();

  const chosen = orders.filter((o) => sel.selected.has(o.id));
  const eligible = (to: Target) => chosen.filter((o) => ORDER_TRANSITIONS[o.status].includes(to)).length;

  async function run(to: Target) {
    const n = eligible(to);
    const t = TARGET_LABEL[to];
    const skip = sel.count - n;
    const ok = await confirm({
      title: t.title,
      body: <>{t.body}<br /><strong>{n} de {sel.count}</strong> {sel.count === 1 ? "pedido elegido" : "pedidos elegidos"} cambiarán{skip ? `; ${skip} se saltan porque su estado no lo permite` : ""}.</>,
      confirmLabel: n === 1 ? "Actualizar 1 pedido" : `Actualizar ${n} pedidos`,
    });
    if (!ok) return;
    start(async () => {
      const r = await bulkSetOrderStatus(sel.ids, to);
      toast(r.message, r.status === "success" ? "ok" : "error");
      if (r.updated) {
        sel.clear();
        router.refresh();
      }
    });
  }

  if (orders.length === 0) return <>{emptyNode}</>;
  return (
    <>
      <BulkBar count={sel.count} all={sel.all} some={sel.some} onToggleAll={sel.toggleAll} noun={["pedido", "pedidos"]}>
        {(["preparing", "shipped", "delivered"] as const).map((to) => (
          <button key={to} type="button" className={btn.secondary} disabled={pending || eligible(to) === 0} onClick={() => run(to)} title={eligible(to) === 0 ? "Ninguno de los elegidos puede pasar a ese estado" : undefined}>
            {TARGET_LABEL[to].button}
          </button>
        ))}
      </BulkBar>
      <div className="atable-wrap">
        <table className={`atable ${b.wide}`} aria-busy={pending}>
          <thead>
            <tr>
              <th className={b.sel}>{sel.count ? <span className="sr-only">Seleccionar</span> : <Check checked={sel.all} indeterminate={sel.some} onChange={sel.toggleAll} label="Seleccionar todos los pedidos de esta página" />}</th>
              <th>Pedido</th><th>Fecha</th><th>Cliente</th><th className="num">Total</th><th>Estado del pago</th><th>Estado de preparación del pedido</th><th>Artículos</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id} className={`${b.row} ${sel.selected.has(o.id) ? b.isSel : ""}`} onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button,input,label")) router.push(`/admin/pedidos/${o.id}`); }}>
                <td className={b.sel}><Check checked={sel.selected.has(o.id)} onChange={() => sel.toggle(o.id)} label={`Seleccionar pedido #${o.number}`} /></td>
                <td><a href={`/admin/pedidos/${o.id}`} className="link-underline"><strong>#{o.number}</strong></a></td>
                <td className="nowrap">{formatDateTime(o.created_at)}</td>
                <td className={b.who}>{o.guest_name}<br /><small>{o.address?.comuna ? `${o.address.comuna} · ` : ""}{o.guest_email}</small></td>
                <td className="num">{formatCLP(o.total_clp)}</td>
                <td data-col="pago"><PaymentBadge order={o} /></td>
                <td data-col="estado"><FulfillmentBadge order={o} /></td>
                <td className="nowrap">{o.units} {o.units === 1 ? "artículo" : "artículos"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog}
    </>
  );
}
