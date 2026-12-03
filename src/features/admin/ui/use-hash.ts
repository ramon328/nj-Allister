"use client";
import { useSyncExternalStore } from "react";

/* Formularios que se abren con un enlace "#ancla" (p. ej. "Crear código" → #nuevo-codigo), como el
   botón "Crear descuento" de Shopify: la lista se ve limpia y el formulario aparece solo al pedirlo. */

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

export function useHashOpen(anchor: string): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(subscribe, () => window.location.hash === `#${anchor}`, () => false);
  const set = (next: boolean) => {
    if (next) window.location.hash = anchor;
    else {
      history.replaceState(null, "", window.location.pathname + window.location.search);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  };
  return [open, set];
}
