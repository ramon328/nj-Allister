/** Texto de la línea de descuento en pedido, panel y correos: "2x1 aplicado", "Código HOLA10" o ambos. */
export function discountLabel(promotionLabel: string | null | undefined, promoCode: string | null | undefined): string | null {
  const parts = [promotionLabel ? `${promotionLabel} aplicado` : null, promoCode ? `Código ${promoCode}` : null].filter(Boolean);
  return parts.length ? parts.join(" + ") : null;
}
