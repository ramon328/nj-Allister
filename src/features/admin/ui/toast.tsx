"use client";
import { useSyncExternalStore } from "react";
import s from "./shell.module.css";
import { Icon } from "./icons";

/** Avisos efímeros del panel (estilo Shopify): `toast("Pedido actualizado")` desde cualquier componente cliente. */
type Toast = { id: number; text: string; tone: "ok" | "error" };
let toasts: Toast[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(text: string, tone: Toast["tone"] = "ok") {
  const id = ++seq;
  toasts = [...toasts.slice(-2), { id, text, tone }];
  emit();
  setTimeout(() => dismiss(id), tone === "error" ? 6000 : 3500);
}
function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

const EMPTY: Toast[] = [];
export function Toaster() {
  const list = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => toasts, () => EMPTY);
  return (
    <div className={s.toasts} aria-live="polite" role="status">
      {list.map((t) => (
        <div key={t.id} className={`${s.toast} ${t.tone === "error" ? s.toastError : ""}`}>
          <span>{t.text}</span>
          <button type="button" onClick={() => dismiss(t.id)} aria-label="Cerrar aviso" className={s.toastClose}><Icon name="close" /></button>
        </div>
      ))}
    </div>
  );
}
