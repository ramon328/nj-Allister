"use client";
import { useSyncExternalStore } from "react";
import { cart } from "@/features/cart/store";
import type { ReelProduct } from "../shared";

/* Utilidades del navegador para los reels: contador por reel, agregar al carro y movimiento reducido. */

/** Suma un clic / agregado al carro al reel (sin datos personales; el servidor limita por IP). */
export function trackReel(post: string, kind: "click" | "add_to_cart"): void {
  try {
    const body = JSON.stringify({ post, kind });
    if (navigator.sendBeacon) navigator.sendBeacon("/api/social/track", new Blob([body], { type: "application/json" }));
    else void fetch("/api/social/track", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true });
  } catch {
    /* el contador nunca debe romper la compra */
  }
}

/** Agrega 1 unidad desde un reel (solo productos sin opciones obligatorias). Abre el carro. */
export function addFromReel(p: ReelProduct, post: string): boolean {
  if (p.needsChoice || p.stock <= 0) return false;
  const ok = cart.add(
    { productId: p.id, slug: p.slug, name: p.name, sku: p.sku, colorLabel: p.color_label, variant: null, instructions: null, price: p.price_clp, comparePrice: p.compare_price_clp, image: p.image_url },
    1,
    { openDrawer: true, contentCategory: "reel" },
  );
  if (ok) trackReel(post, "add_to_cart");
  return ok;
}

const QUERY = "(prefers-reduced-motion: reduce)";
function subscribe(cb: () => void) {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
/** true si el usuario pidió menos movimiento: los reels quedan en su portada hasta que los toque. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
