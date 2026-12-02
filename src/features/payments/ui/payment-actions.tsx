"use client";
import { useId, useRef, useState, useTransition } from "react";
import { Banner, Btn } from "@/components/ui";
import { formatCLP } from "@/lib/format";
import { initialFormState, type FormState } from "@/lib/form-state";
import { refundFlowPayment, syncFlowPayment } from "../actions";

/** Copia un valor (URL de webhook/retorno) y avisa al lector de pantalla. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState<"ok" | "error" | null>(null);
  const id = useId();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied("ok");
    } catch {
      setCopied("error");
    }
    window.setTimeout(() => setCopied(null), 2200);
  };
  return (
    <div className="copyfield">
      <span className="copyfield__label" id={id}>{label}</span>
      <div className="copyfield__row">
        <code aria-labelledby={id}>{value}</code>
        <button type="button" className="chip chip--sm" onClick={copy} aria-label={`Copiar ${label}`}>{copied === "ok" ? "Copiado" : "Copiar"}</button>
      </div>
      <span className="sr-only" aria-live="polite">{copied === "ok" ? `${label} copiada` : copied === "error" ? "No se pudo copiar: selecciónala a mano" : ""}</span>
    </div>
  );
}

/** "Sincronizar": vuelve a consultar el pago en Flow (y concilia si llegó sin aviso). */
export function SyncButton({ orderId, number }: { orderId: string; number: number }) {
  const [state, setState] = useState<FormState>(initialFormState);
  const [pending, start] = useTransition();
  return (
    <span className="payact">
      <button type="button" className="link-underline" disabled={pending} aria-busy={pending} aria-label={`Sincronizar pedido #${number} con Flow`} onClick={() => start(async () => setState(await syncFlowPayment(orderId)))}>
        {pending ? "Sincronizando…" : "Sincronizar"}
      </button>
      {state.message ? <small className={state.status === "error" ? "payact__msg danger" : "payact__msg"} role={state.status === "error" ? "alert" : "status"}>{state.message}</small> : null}
    </span>
  );
}

/**
 * Reembolso en Flow (solo superadmin; el servidor lo vuelve a verificar).
 * Diálogo modal: monto (≤ lo que queda por devolver) y confirmación explícita.
 */
export function RefundButton({ orderId, number, max, email, compact = false }: { orderId: string; number: number; max: number; email: string; compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [amount, setAmount] = useState(String(max));
  const [state, setState] = useState<FormState>(initialFormState);
  const [pending, start] = useTransition();
  const ids = useId();
  const value = Number(amount);
  const invalid = !Number.isInteger(value) || value <= 0 || value > max;
  const close = () => dialog.current?.close();
  const open = () => {
    setAmount(String(max));
    setState(initialFormState);
    dialog.current?.showModal();
  };
  return (
    <>
      <button type="button" className={compact ? "link-underline danger" : "btn btn--ghost btn--sm btn--danger"} onClick={open} aria-haspopup="dialog">
        {compact ? "Reembolsar" : <span>Reembolsar</span>}
      </button>
      <dialog ref={dialog} className="adialog" aria-labelledby={`${ids}-t`} aria-describedby={`${ids}-d`} onClose={() => setAmount(String(max))}>
        <form
          method="dialog"
          className="adialog__body"
          onSubmit={(e) => {
            e.preventDefault();
            if (invalid || pending) return;
            start(async () => {
              const r = await refundFlowPayment(orderId, value);
              setState(r);
              if (r.status === "success") window.setTimeout(close, 1800);
            });
          }}
        >
          <h2 className="h4" id={`${ids}-t`}>Reembolsar pedido #{number}</h2>
          <p className="muted" id={`${ids}-d`}>
            Flow le escribirá a <strong>{email}</strong> para que indique dónde depositar. Se puede devolver hasta <strong>{formatCLP(max)}</strong>. No se puede deshacer desde aquí.
          </p>
          <div className="field-group">
            <label htmlFor={`${ids}-a`} className="field-label">Monto a reembolsar (CLP)</label>
            <input id={`${ids}-a`} className={`input${invalid ? " is-invalid" : ""}`} type="number" inputMode="numeric" min={1} max={max} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={invalid} aria-describedby={`${ids}-h`} required />
            <p id={`${ids}-h`} className={invalid ? "field-msg field-msg--error" : "field-msg"}>{invalid ? `Entre $1 y ${formatCLP(max)}.` : value === max ? "Reembolso total." : `Reembolso parcial de ${formatCLP(value)}.`}</p>
          </div>
          {state.message ? <Banner tone={state.status === "success" ? "success" : "error"}>{state.message}</Banner> : null}
          <div className="adialog__actions">
            <button type="button" className="btn btn--ghost" onClick={close} disabled={pending}><span>Cancelar</span></button>
            <Btn type="submit" className="btn--danger" loading={pending} disabled={invalid || state.status === "success"}>Confirmar reembolso</Btn>
          </div>
        </form>
      </dialog>
    </>
  );
}
