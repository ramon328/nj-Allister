import { test, expect } from "@playwright/test";
import { appSecretProof, exchangeCodeForLongLivedToken, metaAuthUrl, MetaError, normalizeVersion, parseScopes, revokeMetaToken, type MetaConfig } from "@/lib/meta/graph";
import { adInsights, dateRange, defaultCaption, findTaggableProduct, igShoppingSetup, listAssets, mapInsight, pickPurchase, productTagsParam, publishToInstagram, topCampaigns } from "@/lib/meta/api";

/** Meta (Graph API): lógica pura con fetch simulado. Ninguna llamada real: nunca publica ni toca anuncios. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const cfg: MetaConfig = { appId: "4632031320402234", appSecret: "secreto-de-prueba", version: "v24.0" };

type Call = { url: URL; method: string; body: URLSearchParams | null };
type Handler = (c: Call) => { status?: number; json: unknown };

/** Reemplaza fetch global por un simulador que registra cada llamada. */
function mockFetch(handler: Handler): { calls: Call[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = init?.body instanceof URLSearchParams ? init.body : null;
    const call: Call = { url, method: init?.method ?? "GET", body };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

const param = (c: Call, k: string) => c.url.searchParams.get(k) ?? c.body?.get(k) ?? null;

test.describe("configuración", () => {
  test("versión y permisos", () => {
    expect(normalizeVersion(undefined)).toBe("v24.0");
    expect(normalizeVersion("v25.0")).toBe("v25.0");
    expect(normalizeVersion("23")).toBe("v23.0");
    expect(normalizeVersion("basura")).toBe("v24.0");
    expect(parseScopes("")).toContain("ads_read");
    expect(parseScopes("ads_read, pages_show_list ads_read")).toEqual(["ads_read", "pages_show_list"]);
  });

  test("URL del diálogo de Facebook Login", () => {
    const u = new URL(metaAuthUrl(cfg, { redirectUri: "http://localhost:3005/api/admin/meta/callback", state: "abc", scopes: ["ads_read", "instagram_basic"] }));
    expect(u.origin + u.pathname).toBe("https://www.facebook.com/v24.0/dialog/oauth");
    expect(u.searchParams.get("client_id")).toBe(cfg.appId);
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:3005/api/admin/meta/callback");
    expect(u.searchParams.get("state")).toBe("abc");
    expect(u.searchParams.get("scope")).toBe("ads_read,instagram_basic");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.toString()).not.toContain(cfg.appSecret);
  });

  test("con config_id (login para empresas) no envía scope", () => {
    const u = new URL(metaAuthUrl(cfg, { redirectUri: "https://x.cl/cb", state: "s", scopes: ["ads_read"], configId: "1458088519600634" }));
    expect(u.searchParams.get("config_id")).toBe("1458088519600634");
    expect(u.searchParams.get("scope")).toBeNull();
    expect(u.searchParams.get("response_type")).toBe("code");
    // Un config_id inválido cae a la lista de permisos.
    const v = new URL(metaAuthUrl(cfg, { redirectUri: "https://x.cl/cb", state: "s", scopes: ["ads_read"], configId: "abc" }));
    expect(v.searchParams.get("config_id")).toBeNull();
    expect(v.searchParams.get("scope")).toBe("ads_read");
  });
});

test.describe("OAuth", () => {
  test("code → token corto → token largo → usuario y permisos", async () => {
    const m = mockFetch((c) => {
      if (c.url.pathname.endsWith("/oauth/access_token") && c.url.searchParams.get("code")) return { json: { access_token: "CORTO", expires_in: 3600 } };
      if (c.url.pathname.endsWith("/oauth/access_token")) return { json: { access_token: "LARGO", expires_in: 5_184_000 } };
      if (c.url.pathname.endsWith("/me/permissions")) return { json: { data: [{ permission: "ads_read", status: "granted" }, { permission: "instagram_content_publish", status: "declined" }] } };
      if (c.url.pathname.endsWith("/me")) return { json: { id: "123", name: "Dueño Allister" } };
      return { status: 404, json: { error: { message: "?" } } };
    });
    try {
      const now = Date.UTC(2026, 0, 1);
      const r = await exchangeCodeForLongLivedToken(cfg, "CODIGO", "http://localhost:3005/api/admin/meta/callback", now);
      expect(r).toEqual({ token: "LARGO", expiresAt: new Date(now + 5_184_000_000).toISOString(), userId: "123", userName: "Dueño Allister", scopes: ["ads_read"] });
      const [first, second] = m.calls;
      expect(first.url.searchParams.get("redirect_uri")).toBe("http://localhost:3005/api/admin/meta/callback");
      expect(first.url.searchParams.get("client_secret")).toBe(cfg.appSecret);
      expect(second.url.searchParams.get("grant_type")).toBe("fb_exchange_token");
      expect(second.url.searchParams.get("fb_exchange_token")).toBe("CORTO");
      // Las lecturas con el token llevan appsecret_proof.
      const me = m.calls.find((c) => c.url.pathname.endsWith("/me"))!;
      expect(me.url.searchParams.get("appsecret_proof")).toBe(appSecretProof("LARGO", cfg.appSecret));
    } finally {
      m.restore();
    }
  });

  test("code inválido → MetaError; token vencido (190) → auth", async () => {
    const m = mockFetch(() => ({ status: 400, json: { error: { message: "Error validating access token", type: "OAuthException", code: 190 } } }));
    try {
      const err = await exchangeCodeForLongLivedToken(cfg, "MALO", "x").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MetaError);
      expect((err as MetaError).code).toBe("auth");
    } finally {
      m.restore();
    }
  });

  test("desconectar: DELETE /me/permissions (falla silenciosa)", async () => {
    const m = mockFetch(() => ({ json: { success: true } }));
    try {
      expect(await revokeMetaToken(cfg, "TOK")).toBe(true);
      expect(m.calls[0].method).toBe("DELETE");
      expect(m.calls[0].url.pathname).toBe("/v24.0/me/permissions");
      expect(m.calls[0].body?.get("access_token")).toBe("TOK");
    } finally {
      m.restore();
    }
  });
});

test.describe("activos e insights", () => {
  test("lista activos aunque falte business_management", async () => {
    const m = mockFetch((c) => {
      if (c.url.pathname.endsWith("/me/businesses")) return { status: 403, json: { error: { message: "Missing permission", code: 200 } } };
      if (c.url.pathname.endsWith("/me/adaccounts")) return { json: { data: [{ id: "act_111", account_id: "111", name: "Allister", currency: "CLP", account_status: 1 }] } };
      if (c.url.pathname.endsWith("/me/accounts")) return { json: { data: [{ id: "222", name: "Allister Eyewear", instagram_business_account: { id: "333", username: "allister.eyewear" } }, { id: "444", name: "Otra" }] } };
      return { status: 404, json: {} };
    });
    try {
      const a = await listAssets(cfg, "TOK");
      expect(a.businesses).toEqual([]);
      expect(a.adAccounts).toEqual([{ id: "111", name: "Allister", currency: "CLP", status: 1 }]);
      expect(a.pages[0].ig).toEqual({ id: "333", username: "allister.eyewear", picture: null });
      expect(a.pages[1].ig).toBeNull();
    } finally {
      m.restore();
    }
  });

  test("compras: usa un solo tipo de acción (no suma duplicados)", () => {
    expect(pickPurchase([{ action_type: "purchase", value: "3" }, { action_type: "offsite_conversion.fb_pixel_purchase", value: "3" }, { action_type: "omni_purchase", value: "4" }])).toBe(4);
    expect(pickPurchase([{ action_type: "offsite_conversion.fb_pixel_purchase", value: "2" }, { action_type: "link_click", value: "50" }])).toBe(2);
    expect(pickPurchase(undefined)).toBe(0);
  });

  test("mapInsight: ROAS = valor de compras / inversión; sin gasto → null", () => {
    const r = mapInsight({ spend: "10000", impressions: "5000", clicks: "100", ctr: "2", actions: [{ action_type: "purchase", value: "2" }], action_values: [{ action_type: "purchase", value: "79980" }] });
    expect(r).toEqual({ spend: 10000, impressions: 5000, clicks: 100, ctr: 2, purchases: 2, purchaseValue: 79980, roas: 7.998 });
    expect(mapInsight(undefined).roas).toBeNull();
    expect(mapInsight({ impressions: "200", clicks: "5" }).ctr).toBe(2.5);
  });

  test("top 5 campañas por inversión", () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ campaign_id: String(i), campaign_name: `C${i}`, spend: String(i * 100) }));
    expect(topCampaigns(rows).map((c) => c.id)).toEqual(["6", "5", "4", "3", "2"]);
  });

  test("adInsights pide el rango y nivel campaña", async () => {
    const m = mockFetch((c) => (c.url.searchParams.get("level") === "campaign" ? { json: { data: [{ campaign_id: "9", campaign_name: "Verano", spend: "500" }] } } : { json: { data: [{ spend: "500", impressions: "1000", clicks: "10" }] } }));
    try {
      const range = dateRange(7, new Date("2026-03-10T15:00:00Z"));
      expect(range).toEqual({ since: "2026-03-04", until: "2026-03-10" });
      const r = await adInsights(cfg, "TOK", "act_111", range);
      expect(r.total.spend).toBe(500);
      expect(r.campaigns[0].name).toBe("Verano");
      expect(m.calls.every((c) => c.url.pathname === "/v24.0/act_111/insights")).toBe(true);
      expect(JSON.parse(m.calls[0].url.searchParams.get("time_range")!)).toEqual(range);
    } finally {
      m.restore();
    }
  });
});

test.describe("publicar en Instagram (simulado)", () => {
  const noSleep = async () => {};

  test("una foto: contenedor → media_publish", async () => {
    const m = mockFetch((c) => {
      if (c.method === "POST" && c.url.pathname.endsWith("/555/media")) return { json: { id: "C1" } };
      if (c.method === "POST" && c.url.pathname.endsWith("/555/media_publish")) return { json: { id: "M1" } };
      if (c.url.pathname.endsWith("/C1")) return { json: { status_code: "FINISHED" } };
      if (c.url.pathname.endsWith("/M1")) return { json: { permalink: "https://www.instagram.com/p/x/" } };
      return { status: 404, json: { error: { message: "?" } } };
    });
    try {
      const r = await publishToInstagram(cfg, "TOK", "555", { imageUrls: ["https://x.supabase.co/a.jpg"], caption: "Hola" }, noSleep);
      expect(r).toEqual({ mediaId: "M1", permalink: "https://www.instagram.com/p/x/" });
      const create = m.calls.find((c) => c.url.pathname.endsWith("/555/media"))!;
      expect(param(create, "image_url")).toBe("https://x.supabase.co/a.jpg");
      expect(param(create, "caption")).toBe("Hola");
      expect(param(m.calls.find((c) => c.url.pathname.endsWith("/media_publish"))!, "creation_id")).toBe("C1");
      // El token va en el cuerpo del POST, no en la URL.
      expect(create.url.searchParams.get("access_token")).toBeNull();
    } finally {
      m.restore();
    }
  });

  test("carrusel: hijos is_carousel_item + CAROUSEL con children", async () => {
    let n = 0;
    const m = mockFetch((c) => {
      if (c.method === "POST" && c.url.pathname.endsWith("/555/media")) return { json: { id: param(c, "media_type") === "CAROUSEL" ? "CAR" : `H${++n}` } };
      if (c.method === "POST" && c.url.pathname.endsWith("/media_publish")) return { json: { id: "M2" } };
      return { json: { status_code: "FINISHED" } };
    });
    try {
      await publishToInstagram(cfg, "TOK", "555", { imageUrls: ["https://a/1.jpg", "https://a/2.jpg"], caption: "Carrusel" }, noSleep);
      const posts = m.calls.filter((c) => c.method === "POST" && c.url.pathname.endsWith("/555/media"));
      expect(posts.slice(0, 2).every((c) => param(c, "is_carousel_item") === "true" && !param(c, "caption"))).toBe(true);
      const car = posts.find((c) => param(c, "media_type") === "CAROUSEL")!;
      expect(param(car, "children")).toBe("H1,H2");
      expect(param(car, "caption")).toBe("Carrusel");
      expect(param(m.calls.find((c) => c.url.pathname.endsWith("/media_publish"))!, "creation_id")).toBe("CAR");
    } finally {
      m.restore();
    }
  });

  test("valida antes de llamar: sin imágenes, más de 10 o no https", async () => {
    const m = mockFetch(() => ({ json: {} }));
    try {
      await expect(publishToInstagram(cfg, "T", "1", { imageUrls: [], caption: "x" }, noSleep)).rejects.toBeInstanceOf(MetaError);
      await expect(publishToInstagram(cfg, "T", "1", { imageUrls: Array(11).fill("https://a/b.jpg"), caption: "x" }, noSleep)).rejects.toBeInstanceOf(MetaError);
      await expect(publishToInstagram(cfg, "T", "1", { imageUrls: ["http://a/b.jpg"], caption: "x" }, noSleep)).rejects.toBeInstanceOf(MetaError);
      expect(m.calls).toHaveLength(0);
    } finally {
      m.restore();
    }
  });

  test("contenedor con ERROR → no publica", async () => {
    const m = mockFetch((c) => (c.method === "POST" ? { json: { id: "C9" } } : { json: { status_code: "ERROR", status: "Formato no soportado" } }));
    try {
      await expect(publishToInstagram(cfg, "T", "1", { imageUrls: ["https://a/b.jpg"], caption: "x" }, noSleep)).rejects.toThrow(/Formato no soportado/);
      expect(m.calls.some((c) => c.url.pathname.endsWith("/media_publish"))).toBe(false);
    } finally {
      m.restore();
    }
  });

  test("texto sugerido", () => {
    expect(defaultCaption({ name: "Luxe Ryder", priceLabel: "$39.990", url: "https://allister-eyewear.com/lentes/luxe-ryder" })).toContain("https://allister-eyewear.com/lentes/luxe-ryder");
  });
});

test.describe("etiquetas de producto en Instagram (simulado)", () => {
  const noSleep = async () => {};

  test("product_tags: único, máx. 5, coordenadas dentro de la foto", () => {
    expect(productTagsParam([])).toBeUndefined();
    const tags = JSON.parse(productTagsParam(["1", "1", "2", "3", "4", "5", "6"]) as string) as Array<{ product_id: string; x: number; y: number }>;
    expect(tags.map((t) => t.product_id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(tags.every((t) => t.x >= 0 && t.x <= 1 && t.y >= 0 && t.y <= 1)).toBe(true);
  });

  test("una foto con etiqueta: product_tags en el contenedor", async () => {
    const m = mockFetch((c) => {
      if (c.method === "POST" && c.url.pathname.endsWith("/555/media")) return { json: { id: "C1" } };
      if (c.method === "POST" && c.url.pathname.endsWith("/media_publish")) return { json: { id: "M1" } };
      return { json: { status_code: "FINISHED" } };
    });
    try {
      await publishToInstagram(cfg, "TOK", "555", { imageUrls: ["https://a/1.jpg"], caption: "x", productIds: ["987"] }, noSleep);
      const create = m.calls.find((c) => c.method === "POST" && c.url.pathname.endsWith("/555/media"))!;
      expect(JSON.parse(param(create, "product_tags") as string)).toEqual([{ product_id: "987", x: 0.5, y: 0.8 }]);
    } finally {
      m.restore();
    }
  });

  test("carrusel con etiqueta: solo en la primera foto; sin etiqueta no envía product_tags", async () => {
    let n = 0;
    const m = mockFetch((c) => {
      if (c.method === "POST" && c.url.pathname.endsWith("/555/media")) return { json: { id: param(c, "media_type") === "CAROUSEL" ? "CAR" : `H${++n}` } };
      if (c.method === "POST" && c.url.pathname.endsWith("/media_publish")) return { json: { id: "M2" } };
      return { json: { status_code: "FINISHED" } };
    });
    try {
      await publishToInstagram(cfg, "TOK", "555", { imageUrls: ["https://a/1.jpg", "https://a/2.jpg"], caption: "x", productIds: ["987"] }, noSleep);
      const posts = m.calls.filter((c) => c.method === "POST" && c.url.pathname.endsWith("/555/media"));
      expect(param(posts[0], "product_tags")).toContain("987");
      expect(param(posts[1], "product_tags")).toBeNull();
      expect(param(posts[2], "product_tags")).toBeNull();
      await publishToInstagram(cfg, "TOK", "555", { imageUrls: ["https://a/1.jpg"], caption: "x" }, noSleep);
      expect(m.calls.filter((c) => c.method === "POST" && c.url.pathname.endsWith("/555/media")).every((c, i) => i < 3 || param(c, "product_tags") === null)).toBe(true);
    } finally {
      m.restore();
    }
  });

  test("elegibilidad y catálogos; sin tienda aprobada no pide catálogos", async () => {
    const m = mockFetch((c) => {
      if (c.url.pathname.endsWith("/555/available_catalogs")) return { json: { data: [{ catalog_id: "111", catalog_name: "Allister", shop_name: "Allister Shop" }, { catalog_name: "sin id" }] } };
      if (c.url.pathname.endsWith("/555")) return { json: { shopping_product_tag_eligibility: true } };
      if (c.url.pathname.endsWith("/666")) return { json: { shopping_product_tag_eligibility: false } };
      return { status: 404, json: { error: { message: "?" } } };
    });
    try {
      expect(await igShoppingSetup(cfg, "T", "555")).toEqual({ eligible: true, catalogs: [{ id: "111", name: "Allister", shopName: "Allister Shop" }] });
      expect(await igShoppingSetup(cfg, "T", "666")).toEqual({ eligible: false, catalogs: [] });
      expect(m.calls.some((c) => c.url.pathname.endsWith("/666/available_catalogs"))).toBe(false);
    } finally {
      m.restore();
    }
  });

  test("busca el producto por retailer_id exacto", async () => {
    const m = mockFetch(() => ({
      json: { data: [{ product_id: 1, retailer_id: "LUXE-01-NEGRO", product_name: "Otro", review_status: "approved" }, { product_id: 2, retailer_id: "LUXE-01", product_name: "Luxe", review_status: "pending" }] },
    }));
    try {
      expect(await findTaggableProduct(cfg, "T", "555", "111", "LUXE-01")).toEqual({ productId: "2", retailerId: "LUXE-01", name: "Luxe", reviewStatus: "pending" });
      expect(await findTaggableProduct(cfg, "T", "555", "111", "NO-EXISTE")).toBeNull();
      expect(m.calls[0].url.searchParams.get("catalog_id")).toBe("111");
      expect(m.calls[0].url.searchParams.get("q")).toBe("LUXE-01");
    } finally {
      m.restore();
    }
  });
});
