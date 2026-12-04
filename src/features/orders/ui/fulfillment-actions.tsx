"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { OrderView } from "@/lib/supabase/database.types";
import { initialFormState } from "@/lib/form-state";
import { btn } from "@/features/admin/ui/page";
import { toast } from "@/features/admin/ui/toast";
import { useConfirm } from "@/features/admin/ui/confirm";
import { adminUpdateOrder } from "../actions";
import s from "./admin-order.module.css";

/** Acciones de preparación del pedido (Shopify "Preparar artículos"): usa la misma acción y reglas del formulario. */
export function FulfillmentActions({ order }: { order: Pick<OrderView, "id" | "status" | "tracking" | "admin_notes"> }) {
  const router = useRouter();
  const [tracking, setTracking] = useState(order.tracking ?? "");
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();

  function move(status: "preparing" | "shipped" | "delivered", title: string, body: string) {
    void confirm({ title, body, confirmLabel: "Confirmar" }).then((ok) => {
      if (!ok) return;
      start(async () => {
        const fd = new FormData();
        fd.set("id", order.id);
        fd.set("status", status);
        fd.set("tracking", tracking);
        fd.set("admin_notes", order.admin_notes ?? "");
        const r = await adminUpdateOrder(initialFormState, fd);
        toast(r.message ?? (r.status === "success" ? "Pedido actualizado." : "No se pudo actualizar."), r.status === "success" ? "ok" : "error");
        if (r.status === "success") router.refresh();
      });
    });
  }

  if (order.status === "paid" || order.status === "preparing") {
    return (
      <div className={s.fulfil}>
        <label className={s.fulfilField}>
          <span>N° de seguimiento <small>(opcional, va en el correo de envío)</small></span>
          <input className="input input--sm" value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={120} placeholder="Ej. Starken 123456789" />
        </label>
        <div className={s.fulfilBtns}>
          {order.status === "paid" ? <button type="button" className={btn.secondary} disabled={pending} onClick={() => move("preparing", "¿Marcar como preparando?", "Se avisa al cliente por correo que su pedido se está preparando.")}>Marcar como preparando</button> : null}
          <button type="button" className={btn.primary} disabled={pending} onClick={() => move("shipped", "¿Marcar como enviado?", tracking ? `Se envía el correo de despacho con el seguimiento ${tracking}.` : "Se envía el correo de despacho sin número de seguimiento.")}>
            {pending ? "Guardando…" : "Marcar como enviado"}
          </button>
        </div>
        {dialog}
      </div>
    );
  }
  if (order.status === "shipped") {
    return (
      <div className={s.fulfilBtns}>
        <button type="button" className={btn.secondary} disabled={pending} onClick={() => move("delivered", "¿Marcar como entregado?", "El pedido queda cerrado como entregado y se avisa al cliente.")}>{pending ? "Guardando…" : "Marcar como entregado"}</button>
        {dialog}
      </div>
    );
  }
  return null;
}
