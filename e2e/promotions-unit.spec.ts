import { test, expect } from "@playwright/test";
import { applyRule, bestPromotion, computeTotals, type PromoLine, type PromotionRule } from "@/features/promotions/compute";
import { chileLocalToIso, isoToChileLocal, promotionFormValues, promotionSchema } from "@/features/promotions/schemas";

/**
 * Promociones automáticas: cálculo puro (el mismo que replica el SQL de 0019), sin navegador ni BD.
 * La concordancia con el SQL real está en promotions-sql.spec.ts.
 */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const NOW = Date.parse("2026-12-10T12:00:00-03:00");
const rule = (over: Partial<PromotionRule> = {}): PromotionRule => ({
  id: "00000000-0000-4000-8000-000000000001",
  label: "2x1",
  type: "buy_x_get_y",
  buyQty: 2,
  freeQty: 1,
  percent: null,
  startsAt: "2026-12-01T00:00:00-03:00",
  endsAt: "2026-12-23T23:59:59-03:00",
  combinable: false,
  priority: 0,
  createdAt: "2026-12-01T00:00:00Z",
  productIds: null,
  ...over,
});
const P = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
const line = (n: number, unitPrice: number, quantity = 1): PromoLine => ({ productId: P(n), unitPrice, quantity });
const base = { freeShippingMin: 39900, shipping: 3990, now: NOW };

test.describe("Promociones — 2x1 (compute.ts)", () => {
  test("1 unidad: sin descuento", () => {
    const t = computeTotals({ ...base, lines: [line(1, 29990)], rules: [rule()] });
    expect(t.promoDiscount).toBe(0);
    expect(t.promotion).toBeNull();
    expect(t.total).toBe(29990 + 3990);
  });

  test("2 unidades de distinto precio: la más barata gratis", () => {
    const t = computeTotals({ ...base, lines: [line(1, 19990), line(2, 39990)], rules: [rule()] });
    expect(t.promoDiscount).toBe(19990);
    expect(t.freeUnits).toEqual([1, 0]);
    expect(t.promotion?.label).toBe("2x1");
    // 59980 − 19990 = 39990 ≥ 39900 → envío gratis
    expect(t.shipping).toBe(0);
    expect(t.total).toBe(39990);
  });

  test("3 unidades: solo la más barata gratis", () => {
    const t = computeTotals({ ...base, lines: [line(1, 30000), line(2, 10000), line(3, 20000)], rules: [rule()] });
    expect(t.promoDiscount).toBe(10000);
    expect(t.freeUnits).toEqual([0, 1, 0]);
  });

  test("4 unidades: las 2 más baratas gratis", () => {
    const t = computeTotals({ ...base, lines: [line(1, 40000), line(2, 30000), line(3, 20000), line(4, 10000)], rules: [rule()] });
    expect(t.promoDiscount).toBe(30000);
    expect(t.freeUnits).toEqual([0, 0, 1, 1]);
  });

  test("cantidad > 1 en una línea cuenta como varias unidades", () => {
    expect(applyRule(rule(), [line(1, 25000, 2)])).toEqual({ discount: 25000, freeUnits: [1] });
    expect(applyRule(rule(), [line(1, 25000, 3), line(2, 9990, 1)])).toEqual({ discount: 9990 + 25000, freeUnits: [1, 1] });
  });

  test("los recargos de opciones (aumento) cuentan en el precio unitario", () => {
    // Mismo producto base 19990; con +1.50 (+2000) es la unidad más cara y se cobra.
    const t = computeTotals({ ...base, lines: [line(1, 19990 + 2000), line(2, 19990)], rules: [rule()] });
    expect(t.promoDiscount).toBe(19990);
    expect(t.freeUnits).toEqual([0, 1]);
  });

  test("empate de precio: la línea posterior recibe el gratis (igual que el SQL)", () => {
    expect(applyRule(rule(), [line(1, 15000), line(2, 15000)]).freeUnits).toEqual([0, 1]);
  });

  test("fuera de vigencia o sin productos elegibles: no aplica", () => {
    expect(bestPromotion([line(1, 1000), line(2, 1000)], [rule()], Date.parse("2026-12-24T00:00:00-03:00")).discount).toBe(0);
    expect(bestPromotion([line(1, 1000), line(2, 1000)], [rule()], Date.parse("2026-12-23T23:59:58-03:00")).discount).toBe(1000);
    expect(bestPromotion([line(1, 1000), line(2, 1000)], [rule({ productIds: [P(3)] })], NOW).discount).toBe(0);
  });

  test("alcance por colección: solo cuentan las unidades elegibles", () => {
    const t = applyRule(rule({ productIds: [P(1), P(2)] }), [line(1, 30000), line(2, 20000), line(3, 5000)]);
    expect(t).toEqual({ discount: 20000, freeUnits: [0, 1, 0] });
  });

  test("varias promociones: gana la que más descuenta; empate por prioridad", () => {
    const pct = rule({ id: "00000000-0000-4000-8000-000000000002", label: "20%", type: "percent_collection", percent: 20 });
    expect(bestPromotion([line(1, 10000), line(2, 10000)], [pct, rule()], NOW).promotion?.label).toBe("2x1");
    expect(bestPromotion([line(1, 50000), line(2, 1000)], [pct, rule()], NOW).promotion?.label).toBe("20%");
    const a = rule({ id: "00000000-0000-4000-8000-00000000000a", label: "A" });
    const b = rule({ id: "00000000-0000-4000-8000-00000000000b", label: "B", priority: 5 });
    expect(bestPromotion([line(1, 1000), line(2, 1000)], [a, b], NOW).promotion?.label).toBe("B");
  });
});

test.describe("Promociones — código vs 2x1", () => {
  test("no combinable: gana el 2x1 si descuenta más; el código no se usa", () => {
    const t = computeTotals({ ...base, lines: [line(1, 30000), line(2, 20000)], rules: [rule()], codePct: 10 });
    expect(t.promoDiscount).toBe(20000);
    expect(t.codeApplied).toBe(false);
    expect(t.codeLostTo?.label).toBe("2x1");
    expect(t.discount).toBe(20000);
  });

  test("no combinable: gana el código si descuenta más", () => {
    const t = computeTotals({ ...base, lines: [line(1, 90000), line(2, 1000)], rules: [rule()], codePct: 10 });
    expect(t.codeApplied).toBe(true);
    expect(t.codeDiscount).toBe(9100);
    expect(t.promotion).toBeNull();
    expect(t.promoLostTo?.label).toBe("2x1");
    expect(t.discount).toBe(9100);
  });

  test("empate: se queda el 2x1 (no gasta el código)", () => {
    const t = computeTotals({ ...base, lines: [line(1, 9000), line(2, 1000)], rules: [rule()], codePct: 10 });
    expect(t.promoDiscount).toBe(1000);
    expect(t.codeApplied).toBe(false);
  });

  test("combinable: se suman (el % sobre el subtotal ya rebajado)", () => {
    const t = computeTotals({ ...base, lines: [line(1, 30000), line(2, 20000)], rules: [rule({ combinable: true })], codePct: 10 });
    expect(t.promoDiscount).toBe(20000);
    expect(t.codeDiscount).toBe(3000);
    expect(t.discount).toBe(23000);
  });

  test("sin promoción: el código se aplica como siempre", () => {
    const t = computeTotals({ ...base, lines: [line(1, 30000)], rules: [rule()], codePct: 10 });
    expect(t.codeApplied).toBe(true);
    expect(t.codeDiscount).toBe(3000);
    expect(t.codeLostTo).toBeNull();
  });
});

test.describe("Promociones — formulario del panel", () => {
  test("fechas en hora de Chile (verano UTC−3) ida y vuelta", () => {
    expect(chileLocalToIso("2026-12-23T23:59:59")).toBe("2026-12-24T02:59:59.000Z");
    expect(isoToChileLocal("2026-12-24T02:59:59.000Z")).toBe("2026-12-23T23:59:59");
    expect(isoToChileLocal("2026-07-01T04:00:00.000Z")).toBe("2026-07-01T00:00"); // invierno UTC−4
  });

  test("schema: 2x1 válido; gratis ≥ lleva y colección vacía se rechazan", () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ name: "2x1 QA", label: "2x1", type: "buy_x_get_y", buy_qty: "2", free_qty: "1", starts_at: "2026-12-01T00:00", ends_at: "2026-12-23T23:59:59", applies_to: "all", active: "on" })) fd.set(k, v);
    const ok = promotionSchema.safeParse(promotionFormValues(fd));
    expect(ok.success, JSON.stringify(ok.error?.issues)).toBe(true);
    expect(ok.data?.ends_at).toBe("2026-12-24T02:59:59.000Z");
    expect(ok.data?.combinable_with_codes).toBe(false);
    fd.set("free_qty", "2");
    expect(promotionSchema.safeParse(promotionFormValues(fd)).success).toBe(false);
    fd.set("free_qty", "1");
    fd.set("applies_to", "collections");
    expect(promotionSchema.safeParse(promotionFormValues(fd)).success).toBe(false);
  });
});
