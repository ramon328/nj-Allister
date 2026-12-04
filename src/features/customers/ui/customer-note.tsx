"use client";
import { initialFormState } from "@/lib/form-state";
import { SaveBar, useSaveForm } from "@/features/admin/ui/save-bar";
import { saveCustomerNote } from "../actions";
import s from "./customers.module.css";

/** Nota interna del cliente (solo la ve el equipo). Barra "Cambios sin guardar" al editar. */
export function CustomerNote({ email, note, updatedAt }: { email: string; note: string; updatedAt: string | null }) {
  const { formRef, state, action, pending, dirty, onChange, discard } = useSaveForm(saveCustomerNote, initialFormState);
  return (
    <form action={action} id="customer-note" ref={formRef} onChange={onChange} className={s.noteForm}>
      <input type="hidden" name="email" value={email} />
      <label htmlFor="customer-note-text" className="sr-only">Nota interna</label>
      <textarea id="customer-note-text" name="note" defaultValue={note} rows={4} maxLength={2000} className="input input--area" placeholder="Ej. prefiere retiro en tienda, cliente frecuente de ópticos…" />
      <p className={s.hint}>{updatedAt ? `Actualizada ${new Date(updatedAt).toLocaleDateString("es-CL")}. ` : ""}Solo la ve el equipo; nunca se comparte con terceros.</p>
      {state.status === "error" && state.message ? <p className={s.err} role="alert">{state.message}</p> : null}
      <SaveBar dirty={dirty} pending={pending} onDiscard={discard} formId="customer-note" label="Nota sin guardar" />
    </form>
  );
}
