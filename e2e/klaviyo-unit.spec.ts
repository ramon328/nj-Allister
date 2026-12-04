import { test, expect } from "@playwright/test";
import { klaviyoSiteId, toKlaviyoCalls } from "@/lib/analytics/events";

/** Klaviyo: lógica pura con fetch simulado. Ninguna llamada real a Klaviyo ni a la base. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

// lib/klaviyo.ts importa "server-only", que lanza fuera de React Server Components: se neutraliza aquí.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const serverOnly = Module._resolveFilename("server-only", module);
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as NodeJS.Module;

type Klaviyo = typeof import("@/lib/klaviyo");
const load = async (): Promise<Klaviyo> => (await import("@/lib/klaviyo")) as Klaviyo;

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function mockFetch(responses: Array<{ status: number; json: unknown }>): { calls: Call[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(input), method: init?.method ?? "GET", headers, body: init?.body ? JSON.parse(String(init.body)) : null });
    const r = responses.shift() ?? { status: 500, json: null };
    return new Response(r.status === 202 ? null : JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/vnd.api+json" } });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

const CFG = { privateKey: "pk_test_123", siteId: "AbC123", listId: "Y6nRLr" };

const ORDER = {
  id: "7a1f0c2e-0000-4000-8000-000000000001",
  number: 1042,
  email: "cliente@example.com",
  name: "Ana María Pérez",
  phone: "9 7879 2683",
  totalClp: 64980,
  subtotalClp: 59990,
  discountClp: 5000,
  shippingClp: 9990,
  promoCode: "HOLA10",
  address: { street: "Av. Providencia", number: "1234", apartment: "Depto 5", comuna: "Providencia", city: "Santiago", region: "Metropolitana", postalCode: null },
  tracking: "CX123",
  paidAt: "2026-12-01T12:00:00.000Z",
  orderUrl: "https://allister-eyewear.com/pedido/x?k=t",
  items: [
    { productId: "p1", sku: "AL-001", name: "Luxe Negro", variantLabel: null, quantity: 2, unitPriceClp: 29995, url: "/lentes/luxe-negro", imageUrl: "/img/luxe.jpg", category: "Anteojos de sol" },
  ],
};

test.describe("configuración", () => {
  test("no-op sin llave privada", async () => {
    const k = await load();
    expect(k.klaviyoConfig({})).toBeNull();
    expect(k.klaviyoConfig({ KLAVIYO_PRIVATE_KEY: "  " })).toBeNull();
    expect(k.klaviyoConfig({ KLAVIYO_PRIVATE_KEY: "pk_x", NEXT_PUBLIC_KLAVIYO_SITE_ID: "AbC123" })).toEqual({ privateKey: "pk_x", siteId: "AbC123", listId: null });
    const m = mockFetch([]);
    await k.sendKlaviyoEvents(null, k.buildOrderEvents(ORDER, "placed", "https://x.cl"));
    m.restore();
    expect(m.calls).toHaveLength(0);
  });

  test("site id y teléfonos", async () => {
    const k = await load();
    expect(klaviyoSiteId("AbC123")).toBe("AbC123");
    expect(klaviyoSiteId("x\"><script>")).toBeNull();
    expect(klaviyoSiteId(undefined)).toBeNull();
    expect(k.normalizeChilePhone("+56 9 7879 2683")).toBe("+56978792683");
    expect(k.normalizeChilePhone("978792683")).toBe("+56978792683");
    expect(k.normalizeChilePhone("22 123 4567")).toBeNull();
    expect(k.splitName("Ana María Pérez")).toEqual({ first_name: "Ana", last_name: "María Pérez" });
  });
});

test.describe("eventos de pedido", () => {
  test("pagado: Placed Order + Ordered Product con CLP, ítems y URLs absolutas", async () => {
    const k = await load();
    const ev = k.buildOrderEvents(ORDER, "placed", "https://allister-eyewear.com/");
    expect(ev.map((e) => e.metric)).toEqual(["Placed Order", "Ordered Product"]);
    const placed = ev[0];
    expect(placed.value).toBe(64980);
    expect(placed.uniqueId).toBe(`placed-${ORDER.id}`);
    expect(placed.profile).toMatchObject({ email: "cliente@example.com", first_name: "Ana", phone_number: "+56978792683" });
    expect(placed.properties.OrderId).toBe("1042");
    expect(placed.properties.DiscountCode).toBe("HOLA10");
    expect(placed.properties.Items).toEqual([
      expect.objectContaining({ ProductID: "AL-001", ProductName: "Luxe Negro", Quantity: 2, ItemPrice: 29995, RowTotal: 59990, ProductURL: "https://allister-eyewear.com/lentes/luxe-negro", ImageURL: "https://allister-eyewear.com/img/luxe.jpg" }),
    ]);
    expect(ev[1].value).toBe(59990);
    expect(ev[1].uniqueId).toBe(`ordered-${ORDER.id}-0`);
  });

  test("creado, enviado y cancelado", async () => {
    const k = await load();
    const started = k.buildOrderEvents(ORDER, "started", "https://x.cl");
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ metric: "Started Checkout", uniqueId: `started-${ORDER.id}` });
    expect(started[0].properties.CheckoutURL).toBe(ORDER.orderUrl);
    const shipped = k.buildOrderEvents(ORDER, "fulfilled", "https://x.cl");
    expect(shipped[0]).toMatchObject({ metric: "Fulfilled Order" });
    expect(shipped[0].properties.TrackingNumber).toBe("CX123");
    expect(k.buildOrderEvents(ORDER, "cancelled", "https://x.cl")[0].metric).toBe("Cancelled Order");
    // Un pedido que nunca se pagó no se "cancela" en Klaviyo (nunca hubo Placed Order).
    expect(k.buildOrderEvents({ ...ORDER, paidAt: null }, "cancelled", "https://x.cl")).toEqual([]);
  });

  test("POST /api/events con encabezados y cuerpo JSON:API", async () => {
    const k = await load();
    const m = mockFetch([{ status: 202, json: null }, { status: 202, json: null }]);
    await k.sendKlaviyoEvents(CFG, k.buildOrderEvents(ORDER, "placed", "https://x.cl"));
    m.restore();
    expect(m.calls).toHaveLength(2);
    const c = m.calls[0];
    expect(c.url).toBe("https://a.klaviyo.com/api/events");
    expect(c.method).toBe("POST");
    expect(c.headers.Authorization).toBe("Klaviyo-API-Key pk_test_123");
    expect(c.headers.revision).toBe(k.KLAVIYO_REVISION);
    expect(c.headers["content-type"]).toBe("application/vnd.api+json");
    expect(c.body).toMatchObject({
      data: {
        type: "event",
        attributes: {
          value: 64980,
          value_currency: "CLP",
          unique_id: `placed-${ORDER.id}`,
          metric: { data: { type: "metric", attributes: { name: "Placed Order" } } },
          profile: { data: { type: "profile", attributes: { email: "cliente@example.com", location: { city: "Providencia", country: "Chile" } } } },
        },
      },
    });
  });

  test("un error de Klaviyo nunca lanza", async () => {
    const k = await load();
    const m = mockFetch([{ status: 400, json: { errors: [{ detail: "Invalid phone number" }] } }]);
    const errors: unknown[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => void errors.push(a);
    await expect(k.sendKlaviyoEvents(CFG, k.buildOrderEvents(ORDER, "started", "https://x.cl"))).resolves.toBeUndefined();
    console.error = orig;
    m.restore();
    expect(String(errors[0])).toContain("Invalid phone number");
  });
});

test.describe("cuenta y suscripción", () => {
  test("GET /api/accounts devuelve el nombre", async () => {
    const k = await load();
    const m = mockFetch([{ status: 200, json: { data: [{ type: "account", id: "AbC123", attributes: { contact_information: { organization_name: "Allister Eyewear" }, public_api_key: "AbC123" } }] } }]);
    const a = await k.getAccount(CFG);
    m.restore();
    expect(m.calls[0].url).toBe("https://a.klaviyo.com/api/accounts");
    expect(m.calls[0].method).toBe("GET");
    expect(a).toEqual({ id: "AbC123", name: "Allister Eyewear", publicKey: "AbC123" });
  });

  test("401 → KlaviyoError con estado", async () => {
    const k = await load();
    const m = mockFetch([{ status: 401, json: { errors: [{ title: "Incorrect authentication credentials." }] } }]);
    const err = await k.getAccount(CFG).catch((e: unknown) => e);
    m.restore();
    expect(err).toBeInstanceOf(k.KlaviyoError);
    expect((err as InstanceType<Klaviyo["KlaviyoError"]>).status).toBe(401);
  });

  test("suscripción con consentimiento explícito a la lista", async () => {
    const k = await load();
    const m = mockFetch([{ status: 202, json: null }]);
    await k.subscribeToList(CFG, "nuevo@example.com", "Newsletter sitio");
    m.restore();
    expect(m.calls[0].url).toBe("https://a.klaviyo.com/api/profile-subscription-bulk-create-jobs");
    expect(m.calls[0].body).toEqual({
      data: {
        type: "profile-subscription-bulk-create-job",
        attributes: {
          custom_source: "Newsletter sitio",
          profiles: { data: [{ type: "profile", attributes: { email: "nuevo@example.com", subscriptions: { email: { marketing: { consent: "SUBSCRIBED" } } } } }] },
        },
        relationships: { list: { data: { type: "list", id: "Y6nRLr" } } },
      },
    });
    await expect(k.subscribeToList({ ...CFG, listId: null }, "x@example.com", "x")).rejects.toThrow("KLAVIYO_LIST_ID");
  });
});

test.describe("eventos del sitio (klaviyo.js)", () => {
  test("Viewed Product y Added to Cart con nombres estándar", () => {
    const item = { id: "AL-001", name: "Luxe Negro", price: 29995, quantity: 1, url: "/lentes/luxe-negro", image: "https://cdn.x/luxe.jpg", category: "Anteojos de sol" };
    const viewed = toKlaviyoCalls("ViewContent", { items: [item], value: 29995 }, "https://allister-eyewear.com");
    expect(viewed[0]).toEqual(["track", "Viewed Product", expect.objectContaining({ ProductName: "Luxe Negro", ProductID: "AL-001", URL: "https://allister-eyewear.com/lentes/luxe-negro", ImageURL: "https://cdn.x/luxe.jpg", Price: 29995, Categories: ["Anteojos de sol"] })]);
    expect(viewed[1][0]).toBe("trackViewedItem");
    const added = toKlaviyoCalls("AddToCart", { items: [{ ...item, quantity: 2 }], value: 59990 }, "https://allister-eyewear.com");
    expect(added).toHaveLength(1);
    expect(added[0]).toEqual(["track", "Added to Cart", expect.objectContaining({ $value: 59990, AddedItemSKU: "AL-001", AddedItemQuantity: 2, CheckoutURL: "https://allister-eyewear.com/checkout" })]);
    // Purchase / InitiateCheckout los manda el servidor con el correo del pedido.
    expect(toKlaviyoCalls("Purchase", { items: [item], value: 1 }, "https://x.cl")).toEqual([]);
    expect(toKlaviyoCalls("InitiateCheckout", { items: [item], value: 1 }, "https://x.cl")).toEqual([]);
  });
});
