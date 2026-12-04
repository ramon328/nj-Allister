import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { guestCheckoutSchema } from "@/features/orders/schemas";

/**
 * Validación del checkout en el servidor (el mismo schema que usa placeGuestOrder), sin navegador
 * ni base de datos: combinaciones reales de comuna / código postal / teléfono que NO deben fallar.
 */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const base = {
  request_id: randomUUID(),
  name: "QA E2E",
  email: "qa.e2e@example.com",
  phone: "+56 9 1234 5678",
  street: "Avenida Apoquindo",
  number: "4501",
  city: "Santiago",
  region: "Metropolitana de Santiago",
  terms: "on",
  items: [{ product_id: randomUUID(), variant: null, quantity: 1, unit_price_clp: 9990 }],
};

const OK: Array<{ comuna: string; postal_code: string; canonical: string; region: string; phone?: string; apartment?: string; name?: string }> = [
  { comuna: "Las Condes", postal_code: "7640000", canonical: "Las Condes", region: "Metropolitana de Santiago", apartment: "Depto 1203" },
  { comuna: "Providencia", postal_code: "7510000", canonical: "Providencia", region: "Metropolitana de Santiago", phone: "912345678" },
  { comuna: "Santiago", postal_code: "8320000", canonical: "Santiago", region: "Metropolitana de Santiago", phone: "56912345678" },
  { comuna: "viña del mar", postal_code: "2520000", canonical: "Viña del Mar", region: "Valparaíso" },
  { comuna: "VIÑA DEL MAR", postal_code: "", canonical: "Viña del Mar", region: "Valparaíso" },
  { comuna: "CONCEPCION", postal_code: "4030000", canonical: "Concepción", region: "Biobío" },
  { comuna: "Puerto Montt", postal_code: "5480000", canonical: "Puerto Montt", region: "Los Lagos" },
  { comuna: "nunoa", postal_code: "", canonical: "Ñuñoa", region: "Metropolitana de Santiago", name: "María José de los Ángeles Fernández Muñoz-Peñaloza" },
  { comuna: "San José de Maipo", postal_code: "9460000", canonical: "San José de Maipo", region: "Metropolitana de Santiago" },
  { comuna: "Maipu", postal_code: "9250000", canonical: "Maipú", region: "Metropolitana de Santiago" },
  { comuna: "Niquen", postal_code: "", canonical: "Ñiquén", region: "Ñuble" },
  { comuna: "san pedro de la paz", postal_code: "4130000", canonical: "San Pedro de la Paz", region: "Biobío" },
];

test.describe("Checkout — schema del servidor", () => {
  for (const c of OK) {
    test(`acepta ${c.comuna || "(vacía)"} ${c.postal_code || "sin código postal"} y la guarda como ${c.canonical}`, () => {
      const r = guestCheckoutSchema.safeParse({ ...base, region: "Metropolitana de Santiago", comuna: c.comuna, postal_code: c.postal_code, phone: c.phone ?? base.phone, apartment: c.apartment ?? "", name: c.name ?? base.name });
      expect(r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)).toEqual([]);
      if (!r.success) return;
      expect(r.data.comuna).toBe(c.canonical);
      expect(r.data.region).toBe(c.region);
      expect(r.data.postal_code).toBe(c.postal_code || null);
      expect(r.data.apartment).toBe(c.apartment ?? null);
    });
  }

  for (const phone of ["+56 9 1234 5678", "912345678", "56912345678", "+56912345678", "9 1234 5678", "+56 (9) 1234-5678", "(9) 8765 4321", "+56 2 2345 6789"]) {
    test(`acepta el teléfono ${phone}`, () => {
      const r = guestCheckoutSchema.safeParse({ ...base, comuna: "Santiago", postal_code: "", phone });
      expect(r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)).toEqual([]);
    });
  }

  test("rechaza teléfonos sin sentido", () => {
    for (const phone of ["123", "abc", "+56 9 1234 5678 ext 99 99 99"]) {
      const r = guestCheckoutSchema.safeParse({ ...base, comuna: "Santiago", postal_code: "", phone });
      expect(r.success, phone).toBe(false);
    }
  });

  test("rechaza comuna inventada y código postal de largo incorrecto", () => {
    const bad = guestCheckoutSchema.safeParse({ ...base, comuna: "Comuna Inventada", postal_code: "" });
    expect(bad.success).toBe(false);
    const short = guestCheckoutSchema.safeParse({ ...base, comuna: "Las Condes", postal_code: "764000" });
    expect(short.success).toBe(false);
    if (!short.success) expect(short.error.issues.map((i) => i.path[0])).toContain("postal_code");
  });
});
