"use client";
import { useEffect, useRef } from "react";
import { track } from "@/lib/analytics/track";
import { contentId, purchaseEventId, type TrackItem } from "@/lib/analytics/events";
import { cartSubtotal, useCart } from "@/features/cart/store";

/* Componentes sin UI que disparan un evento al montarse. Sin pixeles configurados no hacen nada visible. */

/** Ficha de producto. */
export function TrackViewContent({ productId, sku, name, price, url, image, category }: { productId: string; sku: string | null; name: string; price: number; url?: string; image?: string | null; category?: string }) {
  useEffect(() => {
    track("ViewContent", { items: [{ id: contentId(sku, productId), name, price, quantity: 1, url, image, category }], value: price, currency: "CLP" });
  }, [productId, sku, name, price, url, image, category]);
  return null;
}

/** Checkout: una vez por visita, cuando el carro ya cargó desde localStorage y no está vacío. */
export function TrackInitiateCheckout() {
  const state = useCart();
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current || state.items.length === 0) return;
    sent.current = true;
    track("InitiateCheckout", {
      items: state.items.map((i) => ({ id: contentId(i.sku, i.productId), name: i.name, price: i.price, quantity: i.quantity })),
      value: cartSubtotal(state),
      currency: "CLP",
    });
  }, [state]);
  return null;
}

const PURCHASE_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * Página del pedido pagado: Purchase una sola vez por pedido y navegador (marca en localStorage) y solo
 * dentro de 48 h desde el pago (ventana de deduplicación de Meta). Usa el mismo event_id que el servidor.
 */
export function TrackPurchase({ orderId, value, paidAt, items }: { orderId: string; value: number; paidAt: string | null; items: TrackItem[] }) {
  useEffect(() => {
    if (!paidAt || Date.now() - new Date(paidAt).getTime() > PURCHASE_WINDOW_MS) return;
    const key = `al:purchase:${orderId}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      /* sin localStorage: el event_id compartido evita duplicar en Meta/TikTok */
    }
    track("Purchase", { items, value, currency: "CLP", eventId: purchaseEventId(orderId), orderId });
  }, [orderId, value, paidAt, items]);
  return null;
}
