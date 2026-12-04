import { test, expect } from "@playwright/test";
import { promoSchema } from "@/features/catalog/schemas";

/**
 * Formulario de /admin/descuentos (el mismo schema que usa savePromo y el asistente), sin navegador
 * ni base de datos: "Usos máximos" vacío significa sin límite (max_uses = null).
 */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const base = { code: "qa10", discount_pct: "10", min_subtotal_clp: "", expires_at: "", active: "on" };

test.describe("Descuentos — schema del servidor", () => {
  test("usos máximos vacío = sin límite", () => {
    const r = promoSchema.safeParse({ ...base, max_uses: "" });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    expect(r.data?.max_uses).toBeNull();
    expect(r.data?.code).toBe("QA10");
  });

  test("usos máximos ausente (asistente con null) = sin límite", () => {
    const r = promoSchema.safeParse(base);
    expect(r.success).toBe(true);
    expect(r.data?.max_uses).toBeNull();
  });

  test("usos máximos con número se respeta", () => {
    const r = promoSchema.safeParse({ ...base, max_uses: "25" });
    expect(r.success).toBe(true);
    expect(r.data?.max_uses).toBe(25);
  });

  for (const bad of ["0", "-3", "1.5", "abc"]) {
    test(`usos máximos inválido (${bad}) falla`, () => {
      const r = promoSchema.safeParse({ ...base, max_uses: bad });
      expect(r.success).toBe(false);
      expect(r.error?.issues.some((i) => i.path[0] === "max_uses")).toBe(true);
    });
  }
});
