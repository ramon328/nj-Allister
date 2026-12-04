/**
 * Promociones automáticas: cálculo PURO (sin red ni BD), usado por el carro, /carrito y el
 * checkout para el adelanto, y por el panel para la vista previa.
 *
 * Espejo EXACTO de public.compute_promotion() y create_guest_order (supabase/migrations/0019).
 * El total que se cobra lo calcula siempre el servidor; las pruebas (e2e/promotions-*.spec.ts)
 * verifican que ambos lados den lo mismo.
 *
 * - buy_x_get_y (2x1 = buyQty 2, freeQty 1): todas las unidades elegibles del carro, ordenadas
 *   por precio unitario (con recargos de opciones) de mayor a menor; salen gratis las
 *   floor(n / buyQty) * freeQty más baratas. Empate de precio → la línea posterior recibe el "gratis".
 * - percent_collection: floor(subtotal elegible * percent / 100).
 * - Entre promociones gana la de mayor descuento (empate: mayor prioridad, luego la más antigua).
 * - Código de descuento: si la promoción es combinable se aplican ambos (el % sobre el subtotal ya
 *   rebajado); si no, se aplica el que más le conviene al cliente (empate → la promoción).
 */

export type PromotionType = "buy_x_get_y" | "percent_collection";

export type PromotionRule = {
  id: string;
  label: string;
  type: PromotionType;
  buyQty: number;
  freeQty: number;
  percent: number | null;
  startsAt: string;
  endsAt: string | null;
  combinable: boolean;
  priority: number;
  createdAt: string;
  /** null = todos los productos; si no, ids elegibles (resueltos en el servidor por colección o tipo). */
  productIds: string[] | null;
};

export type PromoLine = { productId: string; unitPrice: number; quantity: number };

export type PromotionOutcome = { promotion: PromotionRule | null; discount: number; freeUnits: number[] };

export const isLive = (r: Pick<PromotionRule, "startsAt" | "endsAt">, now: number) =>
  Date.parse(r.startsAt) <= now && (r.endsAt === null || Date.parse(r.endsAt) > now);

const applies = (r: PromotionRule, productId: string) => r.productIds === null || r.productIds.includes(productId);

/** Mismo orden que el SQL: priority desc, created_at asc, id asc. */
export function sortRules(rules: PromotionRule[]): PromotionRule[] {
  return [...rules].sort((a, b) => b.priority - a.priority || Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Descuento y unidades gratis por línea de UNA promoción (sin mirar vigencia). */
export function applyRule(rule: PromotionRule, lines: PromoLine[]): { discount: number; freeUnits: number[] } {
  const freeUnits = lines.map(() => 0);
  const units: Array<{ idx: number; price: number }> = [];
  lines.forEach((l, idx) => {
    if (!applies(rule, l.productId)) return;
    for (let g = 0; g < Math.max(0, l.quantity); g++) units.push({ idx, price: l.unitPrice });
  });
  if (rule.type === "percent_collection") {
    const amount = units.reduce((s, u) => s + u.price, 0);
    return { discount: Math.floor((amount * (rule.percent ?? 0)) / 100), freeUnits };
  }
  // Precio desc, luego línea asc (orden estable = mismo row_number del SQL).
  units.sort((a, b) => b.price - a.price || a.idx - b.idx);
  const k = Math.floor(units.length / rule.buyQty) * rule.freeQty;
  let discount = 0;
  for (const u of units.slice(units.length - k)) {
    discount += u.price;
    freeUnits[u.idx] += 1;
  }
  return { discount, freeUnits };
}

/** La promoción vigente que más descuenta para estas líneas (o ninguna). */
export function bestPromotion(lines: PromoLine[], rules: PromotionRule[], now = Date.now()): PromotionOutcome {
  let best: PromotionOutcome = { promotion: null, discount: 0, freeUnits: lines.map(() => 0) };
  for (const r of sortRules(rules)) {
    if (!isLive(r, now)) continue;
    const res = applyRule(r, lines);
    if (res.discount > best.discount) best = { promotion: r, ...res };
  }
  return best;
}

export type CartTotals = {
  subtotal: number;
  /** Promoción aplicada (null si no aplica o perdió contra el código). */
  promotion: PromotionRule | null;
  promoDiscount: number;
  freeUnits: number[];
  codePct: number;
  codeDiscount: number;
  codeApplied: boolean;
  /** El código es válido pero NO se usó porque la promoción (no combinable) descuenta más o igual. */
  codeLostTo: PromotionRule | null;
  /** La promoción existía pero el código descuenta más y no se acumulan. */
  promoLostTo: PromotionRule | null;
  /** Descuento que la promoción habría dado (para explicar la elección). */
  promoPotential: number;
  discount: number;
  shipping: number;
  total: number;
};

/** Totales del carro (espejo de create_guest_order). codePct = % de un código ya validado (0 = sin código). */
export function computeTotals(input: { lines: PromoLine[]; rules: PromotionRule[]; codePct?: number; freeShippingMin: number; shipping: number; now?: number }): CartTotals {
  const { lines, rules, freeShippingMin } = input;
  const codePct = Math.max(0, Math.floor(input.codePct ?? 0));
  const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const best = bestPromotion(lines, rules, input.now ?? Date.now());
  const zero = lines.map(() => 0);
  let usePromo = false;
  let useCode = false;
  let codeDiscount = 0;
  if (best.discount > 0 && codePct > 0 && best.promotion?.combinable) {
    usePromo = true;
    useCode = true;
    codeDiscount = Math.floor(((subtotal - best.discount) * codePct) / 100);
  } else if (codePct > 0) {
    const c = Math.floor((subtotal * codePct) / 100);
    if (c > best.discount) {
      useCode = true;
      codeDiscount = c;
    } else {
      usePromo = best.discount > 0;
      if (!usePromo) useCode = true; // sin promoción: el código se aplica como siempre (aunque dé 0)
    }
  } else {
    usePromo = best.discount > 0;
  }
  const promoDiscount = usePromo ? best.discount : 0;
  const discount = promoDiscount + (useCode ? codeDiscount : 0);
  const shipping = subtotal - discount >= freeShippingMin ? 0 : input.shipping;
  return {
    subtotal,
    promotion: usePromo ? best.promotion : null,
    promoDiscount,
    freeUnits: usePromo ? best.freeUnits : zero,
    codePct,
    codeDiscount: useCode ? codeDiscount : 0,
    codeApplied: useCode && codePct > 0,
    codeLostTo: codePct > 0 && !useCode ? best.promotion : null,
    promoLostTo: best.discount > 0 && !usePromo ? best.promotion : null,
    promoPotential: best.discount,
    discount,
    shipping,
    total: subtotal - discount + shipping,
  };
}

/** Unidades elegibles de una promoción en el carro (para el aviso "agrega otro par"). */
export const eligibleUnits = (rule: PromotionRule, lines: PromoLine[]) =>
  lines.reduce((n, l) => n + (applies(rule, l.productId) ? l.quantity : 0), 0);

/** ¿Aplica esta promoción a este producto? (badge en la ficha). */
export const promotionAppliesTo = (rule: PromotionRule, productId: string) => applies(rule, productId);

/** "23/12" en hora de Chile. */
export const promoEndLabel = (r: Pick<PromotionRule, "endsAt">) =>
  r.endsAt ? new Date(r.endsAt).toLocaleDateString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit" }) : null;
