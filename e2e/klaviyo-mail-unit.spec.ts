import "./server-only-stub";
import { test, expect } from "@playwright/test";
import * as tx from "@/features/klaviyo/transactional";

/** Correos al cliente vía Klaviyo: enrutamiento por proveedor y respaldo Gmail, con fetch simulado. Sin Klaviyo real ni base. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

// Sin red ni base: el import estático de arriba ya neutralizó "server-only" (ver server-only-stub.ts).
const load = async () => tx;

type Call = { url: string; method: string; body: unknown };

function mockFetch(responses: Array<{ status: number; json: unknown }>): { calls: Call[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const r = responses.shift() ?? { status: 500, json: null };
    return new Response(r.status === 202 ? null : JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/vnd.api+json" } });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

/** Silencia console.error durante el bloque y devuelve lo registrado. */
async function captureErrors<T>(fn: () => Promise<T>): Promise<{ result: T; logs: string[] }> {
  const original = console.error;
  const logs: string[] = [];
  console.error = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
  try {
    return { result: await fn(), logs };
  } finally {
    console.error = original;
  }
}

const CFG = { privateKey: "pk_test_123", siteId: null, listId: null };

const BRAND = {
  siteUrl: "https://allister-eyewear.com",
  logoUrl: "https://allister-eyewear.com/assets/web/logo.png",
  storeName: "Allister Eyewear",
  replyTo: "contacto@allister-eyewear.com",
  whatsapp: "56978792683",
  address: "Macul, Santiago",
  instagramUrl: "https://www.instagram.com/allistereyewear",
};

const DATA = {
  orderId: "7a1f0c2e-0000-4000-8000-000000000001",
  number: 1042,
  createdAt: "2026-11-28T15:42:00.000Z",
  customerName: "Ana María Pérez",
  customerEmail: "cliente@example.com",
  customerPhone: "9 7879 2683",
  items: [
    { name: "Jane", sku: "B009", variantLabel: "Black Gold · Óptico", quantity: 2, unitPriceClp: 29995, imageUrl: "https://cdn.example.com/jane.jpg", productUrl: "https://allister-eyewear.com/lentes/jane" },
  ],
  subtotalClp: 59990,
  discountClp: 5000,
  discountLabel: "Código HOLA10",
  shippingClp: 0,
  totalClp: 54990,
  address: { street: "Av. Providencia", number: "1234", apartment: "Depto 5", comuna: "Providencia", region: "Metropolitana" },
  tracking: "CX123",
  paymentLabel: "Flow · Webpay",
  orderUrl: "https://allister-eyewear.com/pedido/7a1f?k=secreto",
  adminUrl: "https://allister-eyewear.com/admin/pedidos/7a1f",
};

const clp = (s: unknown) => String(s).replace(/\s/g, " ");

test.describe("evento por estado", () => {
  test("métricas con nombres exactos", async () => {
    const t = await load();
    expect(Object.values(t.ORDER_STATUS_METRIC)).toEqual([
      "Allister Pedido Recibido",
      "Allister Pago Confirmado",
      "Allister Pedido Preparando",
      "Allister Pedido Enviado",
      "Allister Pedido Entregado",
      "Allister Pedido Cancelado",
    ]);
  });

  test("enviado: todos los datos de la plantilla, formateados en CLP, unique_id por pedido+estado", async () => {
    const t = await load();
    const e = t.buildStatusEvent("shipped", DATA, BRAND, { heading: "Va en camino, {nombre}" }, new Date("2026-12-01T12:00:00.000Z"));
    expect(e.metric).toBe("Allister Pedido Enviado");
    expect(e.uniqueId).toBe(`allister-shipped-${DATA.orderId}`);
    expect(e.value).toBe(54990);
    expect(e.profile).toMatchObject({ email: "cliente@example.com", first_name: "Ana", last_name: "María Pérez", phone_number: "+56978792683" });
    const p = e.properties;
    expect(p.OrderNumber).toBe(1042);
    expect(p.CustomerName).toBe("Ana María Pérez");
    expect(p.Heading).toBe("Va en camino, Ana");
    expect(p.Subject).toBe("Tu pedido N.º 1042 va en camino");
    expect(p.Items).toEqual([
      { Name: "Jane", Sku: "B009", Variant: "Black Gold · Óptico", Quantity: 2, UnitPrice: expect.any(String), LineTotal: expect.any(String), ShowUnitPrice: true, ImageUrl: "https://cdn.example.com/jane.jpg", ProductUrl: "https://allister-eyewear.com/lentes/jane" },
    ]);
    const item = (p.Items as Array<Record<string, unknown>>)[0];
    expect(clp(item.UnitPrice)).toBe("$29.995");
    expect(clp(item.LineTotal)).toBe("$59.990");
    expect(clp(p.Subtotal)).toBe("$59.990");
    expect(clp(p.Discount)).toBe("$5.000");
    expect(p.DiscountLabel).toBe("Descuento · Código HOLA10");
    expect(p.Shipping).toBe("Gratis");
    expect(clp(p.Total)).toBe("$54.990");
    expect(p.AddressLines).toEqual(["Av. Providencia 1234, Depto 5", "Providencia, Metropolitana"]);
    expect(p.Tracking).toBe("CX123");
    expect(p.PaymentLabel).toBe("Flow · Webpay");
    expect(p.OrderUrl).toBe(DATA.orderUrl);
    expect(p.CtaUrl).toBe(DATA.orderUrl);
    expect(p.CtaLabel).toBe("Seguir mi pedido");
    expect(p.Whatsapp).toBe("56978792683");
    expect(p.WhatsappUrl).toBe("https://wa.me/56978792683");
    expect(p.StoreName).toBe("Allister Eyewear");
  });

  test("sin descuento: Discount null; recibido apunta a pagar", async () => {
    const t = await load();
    const e = t.buildStatusEvent("received", { ...DATA, discountClp: 0, discountLabel: null }, BRAND);
    expect(e.properties.Discount).toBeNull();
    expect(e.properties.DiscountLabel).toBeNull();
    expect(e.properties.CtaLabel).toBe("Pagar ahora");
    expect(e.properties.PaymentText).toBe("Flow · Webpay · pendiente de pago");
  });
});

test.describe("enrutamiento del correo al cliente", () => {
  const event = async () => (await load()).buildStatusEvent("paid", DATA, BRAND);

  test("provider gmail: no toca Klaviyo", async () => {
    const t = await load();
    const ev = await event();
    const m = mockFetch([]);
    let gmail = 0;
    const r = await t.routeOrderMail({ provider: "gmail", cfg: CFG, event: () => ev, gmail: async () => void gmail++, label: "x" });
    m.restore();
    expect(r).toBe("gmail");
    expect(gmail).toBe(1);
    expect(m.calls).toHaveLength(0);
  });

  test("provider klaviyo: un evento y sin Gmail", async () => {
    const t = await load();
    const ev = await event();
    const m = mockFetch([{ status: 202, json: null }]);
    let gmail = 0;
    let logged = 0;
    const r = await t.routeOrderMail({ provider: "klaviyo", cfg: CFG, event: () => ev, gmail: async () => void gmail++, onKlaviyoSent: async () => void logged++, label: "x" });
    m.restore();
    expect(r).toBe("klaviyo");
    expect(gmail).toBe(0);
    expect(logged).toBe(1);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0].url).toBe("https://a.klaviyo.com/api/events");
    const attrs = (m.calls[0].body as { data: { attributes: { metric: { data: { attributes: { name: string } } }; unique_id: string; properties: Record<string, unknown> } } }).data.attributes;
    expect(attrs.metric.data.attributes.name).toBe("Allister Pago Confirmado");
    expect(attrs.unique_id).toBe(`allister-paid-${DATA.orderId}`);
    expect(attrs.properties.OrderUrl).toBe(DATA.orderUrl);
  });

  test("provider klaviyo con error de Klaviyo: respaldo Gmail y log", async () => {
    const t = await load();
    const ev = await event();
    const m = mockFetch([{ status: 500, json: { errors: [{ detail: "boom" }] } }]);
    let gmail = 0;
    let logged = 0;
    const { result, logs } = await captureErrors(() => t.routeOrderMail({ provider: "klaviyo", cfg: CFG, event: () => ev, gmail: async () => void gmail++, onKlaviyoSent: async () => void logged++, label: "pedido 1" }));
    m.restore();
    expect(result).toBe("gmail-fallback");
    expect(gmail).toBe(1);
    expect(logged).toBe(0);
    expect(logs.join("\n")).toContain("Klaviyo falló");
  });

  test("provider klaviyo sin llave: Gmail sin llamar a Klaviyo", async () => {
    const t = await load();
    const ev = await event();
    const m = mockFetch([]);
    let gmail = 0;
    const { result, logs } = await captureErrors(() => t.routeOrderMail({ provider: "klaviyo", cfg: null, event: () => ev, gmail: async () => void gmail++, label: "pedido 1" }));
    m.restore();
    expect(result).toBe("gmail-fallback");
    expect(gmail).toBe(1);
    expect(m.calls).toHaveLength(0);
    expect(logs.join("\n")).toContain("sin configurar");
  });

  test("falla el registro posterior: igual cuenta como enviado por Klaviyo (sin duplicar por Gmail)", async () => {
    const t = await load();
    const ev = await event();
    const m = mockFetch([{ status: 202, json: null }]);
    let gmail = 0;
    const { result } = await captureErrors(() =>
      t.routeOrderMail({ provider: "klaviyo", cfg: CFG, event: () => ev, gmail: async () => void gmail++, onKlaviyoSent: async () => { throw new Error("db caída"); }, label: "x" }),
    );
    m.restore();
    expect(result).toBe("klaviyo");
    expect(gmail).toBe(0);
  });
});
