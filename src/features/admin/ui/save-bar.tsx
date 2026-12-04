"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "@/lib/form-state";
import { Btn } from "@/components/ui";
import { toast } from "./toast";

const serialize = (form: HTMLFormElement | null) =>
  form ? JSON.stringify([...new FormData(form).entries()].map(([k, v]) => [k, typeof v === "string" ? v : v.name])) : "";

/**
 * Formulario con barra contextual "Cambios sin guardar · Descartar / Guardar" (patrón Shopify,
 * el mismo del editor de productos). Detecta cambios comparando el FormData contra lo guardado,
 * avisa con un toast al guardar y protege contra salir con cambios pendientes.
 */
export function useSaveForm(serverAction: (prev: FormState, fd: FormData) => Promise<FormState>, initial: FormState) {
  const formRef = useRef<HTMLFormElement>(null);
  const saved = useRef<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const [state, action, pending] = useActionState(async (prev: FormState, fd: FormData): Promise<FormState> => {
    const r = await serverAction(prev, fd);
    if (r.status === "success") {
      saved.current = serialize(formRef.current);
      setDirty(false);
      if (r.message) toast(r.message);
    } else if (r.status === "error" && r.message) toast(r.message, "error");
    return r;
  }, initial);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const onChange = () => {
    setDirty(serialize(formRef.current) !== saved.current);
  };
  /** Captura el estado inicial al montar (antes de cualquier edición). */
  const refCb = (el: HTMLFormElement | null) => {
    formRef.current = el;
    if (el && saved.current === null) saved.current = serialize(el);
  };
  const discard = () => {
    formRef.current?.reset();
    setDirty(false);
  };
  return { formRef: refCb, form: formRef, state, action, pending, dirty, onChange, discard };
}

export function SaveBar({ dirty, pending, onDiscard, formId, label = "Cambios sin guardar", saveLabel = "Guardar" }: { dirty: boolean; pending: boolean; onDiscard: () => void; formId: string; label?: string; saveLabel?: string }) {
  if (!dirty && !pending) return null;
  return (
    <div className="savebar" role="region" aria-label="Guardar cambios">
      <p className="savebar__msg">{label}</p>
      <div className="savebar__btns">
        <button type="button" className="savebar__discard" onClick={onDiscard} disabled={pending}>Descartar</button>
        <Btn type="submit" form={formId} loading={pending} icon={false}>{saveLabel}</Btn>
      </div>
    </div>
  );
}
