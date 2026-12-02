import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { normalizeEmail, normalizePhone, hashedEmail, metaHashedPhone, tiktokHashedPhone } from "@/lib/analytics/hash";
import { contentId, purchaseEventId, toGa4Params, toMetaCustomData, toTikTokProperties, type TrackPayload } from "@/lib/analytics/events";
import { buildMetaPurchase, buildTikTokPurchase, EMPTY_ATTRIBUTION, type PurchaseContext } from "@/lib/analytics/server-payloads";
import { clickIdsFrom, decodeCookie, encodeCookie, fbcFrom, firstTouchFrom, type FirstTouch } from "@/lib/analytics/attribution";
import { parseTracking, resolvePixels, trackingSchema, DEFAULT_TRACKING } from "@/features/channels/schemas";

/** Medición (pixeles / Conversions API / Events API): lógica pura, sin navegador ni red. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const sha = (v: string) => createHash("sha256").update(v).digest("hex");

test.describe("normalización y hash", () => {
  test("correo: minúsculas y sin espacios; inválido → vacío", () => {
    expect(normalizeEmail("  Ana.Perez@Gmail.COM ")).toBe("ana.perez@gmail.com");
    expect(normalizeEmail("no-es-correo")).toBe("");
    expect(hashedEmail(" Ana@Example.com")).toBe(sha("ana@example.com"));
    expect(hashedEmail("")).toBeUndefined();
  });

  test("teléfono chileno: todas las formas → 569XXXXXXXX", () => {
    for (const raw of ["+56 9 1234 5678", "912345678", "56912345678", "0056912345678", "(+56) 9-1234-5678", "12345678"]) {
      expect(normalizePhone(raw), raw).toBe("56912345678");
    }
    expect(normalizePhone("123")).toBe("");
    expect(normalizePhone(null)).toBe("");
  });

  test("Meta hashea dígitos; TikTok hashea E.164 (+)", () => {
    expect(metaHashedPhone("+56 9 1234 5678")).toBe(sha("56912345678"));
    expect(tiktokHashedPhone("912345678")).toBe(sha("+56912345678"));
    expect(metaHashedPhone("")).toBeUndefined();
  });
});

test.describe("payload de eventos", () => {
  const payload: TrackPayload = {
    items: [
      { id: "ALL-001", name: "Lente Luxe", price: 39990, quantity: 2 },
      { id: "ALL-002", price: 19990, quantity: 1 },
    ],
    value: 99970,
    currency: "CLP",
    eventId: purchaseEventId("o1"),
    orderId: "o1",
  };

  test("content id = SKU (igual que el catálogo) o id del producto", () => {
    expect(contentId("ALL-001", "uuid")).toBe("ALL-001");
    expect(contentId("", "uuid")).toBe("uuid");
    expect(contentId(null, "uuid")).toBe("uuid");
  });

  test("Meta / TikTok / GA4 reciben ids, cantidades y CLP", () => {
    const m = toMetaCustomData(payload);
    expect(m).toMatchObject({ content_ids: ["ALL-001", "ALL-002"], content_type: "product", value: 99970, currency: "CLP", num_items: 3, order_id: "o1" });
    expect(m.contents[0]).toEqual({ id: "ALL-001", quantity: 2, item_price: 39990 });
    const t = toTikTokProperties(payload);
    expect(t.contents[1]).toEqual({ content_id: "ALL-002", content_type: "product", quantity: 1, price: 19990 });
    expect(t).toMatchObject({ value: 99970, currency: "CLP" });
    const g = toGa4Params(payload);
    expect(g).toMatchObject({ transaction_id: "o1", currency: "CLP", value: 99970 });
    expect(g.items[0]).toEqual({ item_id: "ALL-001", item_name: "Lente Luxe", price: 39990, quantity: 2 });
  });

  const ctx: PurchaseContext = {
    order: { id: "o1", total_clp: 99970, guest_email: "Ana@Example.com", guest_phone: "+56 9 1234 5678" },
    lines: [{ product_id: "p1", sku: "ALL-001", name: "Lente Luxe", unit_price_clp: 39990, quantity: 2 }],
    attribution: { fbp: "fb.1.1700000000000.123", fbc: "fb.1.1700000000000.abc", ttclid: "tt123", ttp: "ttp-1", client_ip: "200.1.2.3", user_agent: "UA" },
    siteUrl: "https://allister.test",
    eventTime: 1_800_000_000,
  };

  test("Meta Conversions API: event_id compartido, datos hasheados, sin PII en claro", () => {
    const body = buildMetaPurchase(ctx, "TEST123");
    const ev = body.data?.[0];
    expect(ev).toMatchObject({ event_name: "Purchase", event_id: "purchase-o1", action_source: "website", event_time: 1_800_000_000 });
    expect(ev?.user_data).toMatchObject({ em: [sha("ana@example.com")], ph: [sha("56912345678")], fbp: ctx.attribution.fbp, fbc: ctx.attribution.fbc, client_ip_address: "200.1.2.3", client_user_agent: "UA" });
    expect(ev?.custom_data).toMatchObject({ value: 99970, currency: "CLP", content_ids: ["ALL-001"] });
    expect(body.test_event_code).toBe("TEST123");
    expect(JSON.stringify(body)).not.toContain("Ana@Example.com");
    expect(JSON.stringify(body)).not.toContain("1234 5678");
  });

  test("Meta sin atribución ni código de prueba: omite campos vacíos", () => {
    const body = buildMetaPurchase({ ...ctx, attribution: { ...EMPTY_ATTRIBUTION, client_ip: "local" } });
    expect(body.test_event_code).toBeUndefined();
    const ud = body.data?.[0].user_data ?? {};
    expect(Object.keys(ud).sort()).toEqual(["country", "em", "external_id", "ph"]);
  });

  test("TikTok Events API: CompletePayment con el mismo event_id", () => {
    const body = buildTikTokPurchase(ctx, "PIXELCODE123456", undefined);
    expect(body).toMatchObject({ event_source: "web", event_source_id: "PIXELCODE123456" });
    expect(body.test_event_code).toBeUndefined();
    const ev = body.data?.[0];
    expect(ev).toMatchObject({ event: "CompletePayment", event_id: "purchase-o1", page: { url: "https://allister.test/pedido/o1" } });
    expect(ev?.user).toMatchObject({ email: sha("ana@example.com"), phone: sha("+56912345678"), ttclid: "tt123", ttp: "ttp-1", ip: "200.1.2.3", user_agent: "UA" });
    expect(ev?.properties).toMatchObject({ value: 99970, currency: "CLP", order_id: "o1" });
  });
});

test.describe("atribución (cookies del proxy)", () => {
  test("primer toque: UTM o referente externo; navegación interna no cuenta", () => {
    const ft = firstTouchFrom(new URL("https://allister.test/lentes/x?utm_source=instagram&utm_medium=bio&utm_campaign=verano"), null, 1);
    expect(ft).toEqual({ utm_source: "instagram", utm_medium: "bio", utm_campaign: "verano", landing_path: "/lentes/x", ts: 1 });
    expect(firstTouchFrom(new URL("https://allister.test/"), "https://l.instagram.com/?u=x", 1)).toMatchObject({ referrer: "l.instagram.com" });
    expect(firstTouchFrom(new URL("https://allister.test/"), "https://allister.test/coleccion", 1)).toBeNull();
    expect(firstTouchFrom(new URL("https://allister.test/pedido/1"), "https://www.flow.cl/app/web/pay.php", 1)).toBeNull();
  });

  test("clics de anuncios y _fbc derivado del fbclid", () => {
    const clk = clickIdsFrom(new URL("https://allister.test/?fbclid=AbC&ttclid=T1"), 1700000000000);
    expect(clk).toEqual({ fbclid: "AbC", ttclid: "T1", ts: 1700000000000 });
    expect(fbcFrom(undefined, clk)).toBe("fb.1.1700000000000.AbC");
    expect(fbcFrom("fb.1.1690000000000.ZZ", clk)).toBe("fb.1.1690000000000.ZZ");
    expect(clickIdsFrom(new URL("https://allister.test/"))).toBeNull();
  });

  test("cookie: ida y vuelta; basura → null", () => {
    const ft: FirstTouch = { utm_source: "tiktok", ts: 5 };
    expect(decodeCookie<FirstTouch>(encodeCookie(ft))).toEqual(ft);
    expect(decodeCookie("%%%")).toBeNull();
    expect(decodeCookie(encodeURIComponent('{"a":1}'))).toBeNull();
  });
});

test.describe("ajustes de seguimiento", () => {
  test("acepta etiquetas <meta> pegadas completas y normaliza IDs", () => {
    const r = trackingSchema.parse({
      ...DEFAULT_TRACKING,
      meta_pixel_id: " 123456789012345 ",
      ga4_id: "g-abc123xyz",
      tiktok_pixel_id: "c1a2b3c4d5e6f7g8h9i0",
      meta_domain_verification: '<meta name="facebook-domain-verification" content="abc123def456ghi" />',
      tiktok_site_verification: '<meta name="tiktok-domain-verification" content="tt-code-123" />',
    });
    expect(r).toMatchObject({ meta_pixel_id: "123456789012345", ga4_id: "G-ABC123XYZ", tiktok_pixel_id: "C1A2B3C4D5E6F7G8H9I0", meta_domain_verification: "abc123def456ghi", tiktok_site_verification: "tt-code-123", tiktok_verification_name: "tiktok-domain-verification" });
  });

  test("rechaza formatos inválidos (nada raro llega al HTML)", () => {
    expect(trackingSchema.safeParse({ ...DEFAULT_TRACKING, meta_pixel_id: "abc" }).success).toBe(false);
    expect(trackingSchema.safeParse({ ...DEFAULT_TRACKING, ga4_id: "UA-1234" }).success).toBe(false);
    expect(trackingSchema.safeParse({ ...DEFAULT_TRACKING, meta_domain_verification: '"><script>alert(1)</script>' }).success).toBe(false);
  });

  test("variable de entorno manda; ID inválido no se inyecta; sin IDs → nada", () => {
    expect(resolvePixels(DEFAULT_TRACKING, {})).toEqual({ meta: "", ga4: "", tiktok: "" });
    expect(resolvePixels({ ...DEFAULT_TRACKING, meta_pixel_id: "111111111111111" }, { META_PIXEL_ID: "222222222222222" }).meta).toBe("222222222222222");
    expect(resolvePixels(DEFAULT_TRACKING, { GA4_MEASUREMENT_ID: "javascript:alert(1)" }).ga4).toBe("");
    expect(parseTracking({ meta_pixel_id: 42 })).toEqual(DEFAULT_TRACKING);
    expect(parseTracking(null)).toEqual(DEFAULT_TRACKING);
  });
});
