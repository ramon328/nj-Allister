import { promoEndLabel, type PromotionRule } from "../compute";

/** Badge de la ficha: "2x1 · el de menor precio sale gratis · hasta el 23/12". Precio de lista intacto. */
export function PromoBadge({ rule }: { rule: PromotionRule | null }) {
  if (!rule) return null;
  const end = promoEndLabel(rule);
  const how = rule.type === "buy_x_get_y"
    ? rule.buyQty === 2 && rule.freeQty === 1
      ? "Llévate 2 y el de menor precio sale gratis"
      : `Lleva ${rule.buyQty} y ${rule.freeQty === 1 ? "el de menor precio sale gratis" : `los ${rule.freeQty} de menor precio salen gratis`}`
    : `${rule.percent ?? 0}% de descuento en el carro`;
  return (
    <p className="promo-badge" data-promo={rule.label}>
      <strong>{rule.label}</strong>
      <span>{how}{end ? ` · hasta el ${end}` : ""}. Automático en el carro, combinando colecciones.</span>
    </p>
  );
}
