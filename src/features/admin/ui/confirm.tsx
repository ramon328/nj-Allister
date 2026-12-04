"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import s from "./confirm.module.css";
import { btn } from "./page";

type Ask = { title: string; body?: ReactNode; confirmLabel: string; danger?: boolean };

/**
 * Diálogo de confirmación del panel (reemplaza a window.confirm en acciones masivas).
 * `const { confirm, dialog } = useConfirm(); if (await confirm({...})) …` y renderizar `{dialog}`.
 */
export function useConfirm() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  const confirm = useCallback((a: Ask) => new Promise<boolean>((resolve) => {
    resolver.current = resolve;
    setAsk(a);
  }), []);

  const close = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setAsk(null);
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (ask && d && !d.open) d.showModal();
  }, [ask]);

  const dialog = ask ? (
    <dialog ref={ref} className={s.dialog} aria-labelledby="confirm-title" onCancel={(e) => { e.preventDefault(); close(false); }}>
      <h2 id="confirm-title" className={s.title}>{ask.title}</h2>
      {ask.body ? <div className={s.body}>{ask.body}</div> : null}
      <div className={s.actions}>
        <button type="button" className={btn.secondary} onClick={() => close(false)}>Cancelar</button>
        <button type="button" className={ask.danger ? btn.danger : btn.primary} onClick={() => close(true)} autoFocus>{ask.confirmLabel}</button>
      </div>
    </dialog>
  ) : null;

  return { confirm, dialog };
}
