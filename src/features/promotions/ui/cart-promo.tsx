"use client";
import { useState } from "react";
import { formatCLP } from "@/lib/format";
import type { CartItem } from "@/features/cart/store";
import { computeTotals, eligibleUnits, promoEndLabel, sortRules, isLive, type CartTotals, type PromoLine, type PromotionRule } from "../compute";

export const toPromoLines = (items: CartItem[]): PromoLine[] => items.map((i) => ({ productId: i.productId, unitPrice: i.price, quantity: i.quantity }));

/**
 * Adelanto de totales del carro con la promoción vigente (mismo cálculo que el servidor).
 * La hora se fija al montar: evita lecturas impuras en cada render.
 */
export function useCartTotals(items: CartItem[], promotions: PromotionRule[], opts: { freeShippingMin: number; shipping: number; codePct?: number }): CartTotals & { now: number } {
  const [now] = useState(() => Date.now());
  return { ...computeTotals({ lines: toPromoLines(items), rules: promotions, codePct: opts.codePct, freeShippingMin: opts.freeShippingMin, shipping: opts.shipping, now }), now };
}

/** Fila "2x1 aplicado: −$X" para <dl className="totals">. */
export function PromoTotalRow({ totals }: { totals: CartTotals }) {
  if (!totals.promotion || totals.promoDiscount <= 0) return null;
  return (
    <div className="totals__off totals__promo">
      <dt>{totals.promotion.label} aplicado</dt>
      <dd>−{formatCLP(totals.promoDiscount)}</dd>
    </div>
  );
}

/** Etiqueta "Gratis" en la línea que sale gratis (o "1 gratis" si la línea tiene varias unidades). */
export function FreeTag({ free, quantity, label }: { free: number; quantity: number; label?: string }) {
  if (free <= 0) return null;
  return <span className="free-tag">{quantity > 1 ? `${free} gratis` : "Gratis"}{label ? ` · ${label}` : ""}</span>;
}

/** Aviso cuando falta una unidad para que otra salga gratis (2x1 con 1 par en el carro). */
export function PromoNudge({ items, promotions, now }: { items: CartItem[]; promotions: PromotionRule[]; now: number }) {
  const rule = sortRules(promotions).find((r) => r.type === "buy_x_get_y" && isLive(r, now));
  if (!rule) return null;
  const n = eligibleUnits(rule, toPromoLines(items));
  if (n === 0 || (n + 1) % rule.buyQty !== 0) return null;
  const end = promoEndLabel(rule);
  const until = end ? ` (${rule.label} hasta el ${end})` : ` (${rule.label})`;
  return (
    <p className="promo-nudge" role="status">
      {n < rule.buyQty ? <>Agrega otro par y <strong>llévatelo gratis</strong>{until}.</> : <>Agrega otro par: <strong>el de menor precio sale gratis</strong>{until}.</>}
    </p>
  );
}
