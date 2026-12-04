import { test, expect } from "@playwright/test";
import {
  accountAuthUrl,
  adsAuthUrl,
  campaignReport,
  dateRange,
  exchangeAccountCode,
  exchangeAdsAuthCode,
  mapBusinessProfile,
  mapCampaignReport,
  mapVideos,
  parseAccountScopes,
  refreshAccountToken,
  TikTokError,
  toTikTokError,
} from "@/features/tiktok/api";

/** Cliente de TikTok API for Business: lógica pura con fetch simulado, sin red real. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const cfg = { appId: "123", appSecret: "shh" };
type Call = { url: string; init?: RequestInit };

function mockFetch(responses: unknown[]): { calls: Call[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  let i = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const body = responses[Math.min(i++, responses.length - 1)];
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = original) };
}

test.describe("OAuth", () => {
  test("URLs de autorización llevan app, redirect y estado", () => {
    const ads = new URL(adsAuthUrl(cfg, { redirectUri: "https://x.cl/api/admin/tiktok/callback", state: "abc" }));
    expect(ads.origin + ads.pathname).toBe("https://business-api.tiktok.com/portal/auth");
    expect(ads.searchParams.get("app_id")).toBe("123");
    expect(ads.searchParams.get("redirect_uri")).toBe("https://x.cl/api/admin/tiktok/callback");
    expect(ads.searchParams.get("state")).toBe("abc");
    const acc = new URL(accountAuthUrl(cfg, { redirectUri: "https://x.cl/cb", state: "s", scopes: ["user.info.basic", "video.list"] }));
    expect(acc.searchParams.get("client_key")).toBe("123");
    expect(acc.searchParams.get("scope")).toBe("user.info.basic,video.list");
    expect(acc.searchParams.get("response_type")).toBe("code");
  });

  test("scopes de cuenta: por defecto o desde la variable", () => {
    expect(parseAccountScopes(undefined)).toContain("video.list");
    expect(parseAccountScopes("user.info.basic, video.insights ,bad scope!")).toEqual(["user.info.basic", "video.insights", "bad"]);
  });

  test("auth_code → token + cuentas publicitarias (POST JSON con app_id/secret)", async () => {
    const m = mockFetch([{ code: 0, message: "OK", data: { access_token: "tok", advertiser_ids: ["7001", 7002, "x"], scope: [4, 5] } }]);
    try {
      const r = await exchangeAdsAuthCode(cfg, "AUTH");
      expect(r).toEqual({ token: "tok", advertiserIds: ["7001", "7002"], scopes: ["4", "5"], refreshToken: null, expiresAt: null });
      expect(m.calls[0].url).toBe("https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/");
      expect(m.calls[0].init?.method).toBe("POST");
      expect(JSON.parse(String(m.calls[0].init?.body))).toEqual({ app_id: "123", secret: "shh", auth_code: "AUTH" });
    } finally {
      m.restore();
    }
  });

  test("error de la API (code ≠ 0) se clasifica", async () => {
    const m = mockFetch([{ code: 40105, message: "Access token is incorrect or has been revoked." }]);
    try {
      await expect(exchangeAdsAuthCode(cfg, "AUTH")).rejects.toMatchObject({ code: "auth", apiCode: 40105 });
    } finally {
      m.restore();
    }
    expect(toTikTokError(40100, "too many").code).toBe("rate_limit");
    expect(toTikTokError(40001, "no").code).toBe("permission");
    expect(toTikTokError(50000, "x").code).toBe("http");
  });

  test("cuenta de TikTok: code → access/refresh/open_id con vencimientos; refresh usa grant_type", async () => {
    const now = Date.UTC(2026, 0, 1);
    const data = { access_token: "a", refresh_token: "r", open_id: "oid", scope: "user.info.basic,video.list", expires_in: 86400, refresh_token_expires_in: 31536000 };
    const m = mockFetch([{ code: 0, data }, { code: 0, data: { ...data, access_token: "a2" } }]);
    try {
      const r = await exchangeAccountCode(cfg, "C", "https://x.cl/cb", now);
      expect(r).toMatchObject({ token: "a", refreshToken: "r", openId: "oid", scopes: ["user.info.basic", "video.list"], expiresAt: new Date(now + 86400_000).toISOString() });
      expect(m.calls[0].url).toContain("/tt_user/oauth2/token/");
      expect(JSON.parse(String(m.calls[0].init?.body))).toMatchObject({ client_id: "123", client_secret: "shh", grant_type: "authorization_code", auth_code: "C", redirect_uri: "https://x.cl/cb" });
      const r2 = await refreshAccountToken(cfg, "r", now);
      expect(r2.token).toBe("a2");
      expect(JSON.parse(String(m.calls[1].init?.body))).toMatchObject({ grant_type: "refresh_token", refresh_token: "r" });
    } finally {
      m.restore();
    }
  });

  test("respuesta sin token → bad_response", async () => {
    const m = mockFetch([{ code: 0, data: {} }]);
    try {
      const e = await exchangeAdsAuthCode(cfg, "AUTH").catch((x: unknown) => x);
      expect(e).toBeInstanceOf(TikTokError);
      expect((e as TikTokError).code).toBe("bad_response");
    } finally {
      m.restore();
    }
  });
});

test.describe("reportes", () => {
  test("mapeo de campañas: números desde strings, orden por gasto, CTR sobre totales", () => {
    const r = mapCampaignReport([
      { dimensions: { campaign_id: "1" }, metrics: { campaign_name: "Chica", spend: "10.50", impressions: "1000", clicks: "10", ctr: "1.00", conversion: "1", complete_payment: "1", total_complete_payment_rate: "30" } },
      { dimensions: { campaign_id: 2 }, metrics: { campaign_name: "Grande", spend: "89.5", impressions: "9000", clicks: "90", conversion: "4", complete_payment: "2", total_complete_payment_rate: "120" } },
      { dimensions: { campaign_id: "3" }, metrics: { spend: null } },
    ]);
    expect(r.campaigns.map((c) => c.name)).toEqual(["Grande", "Chica", "3"]);
    expect(r.total).toMatchObject({ spend: 100, impressions: 10000, clicks: 100, conversions: 5, purchases: 3, purchaseValue: 150 });
    expect(r.total.ctr).toBeCloseTo(1);
  });

  test("consulta report/integrated/get con BASIC, AUCTION_CAMPAIGN, arrays JSON y Access-Token", async () => {
    const m = mockFetch([{ code: 0, data: { list: [{ dimensions: { campaign_id: "9" }, metrics: { campaign_name: "A", spend: "5" } }], page_info: { total_number: 1 } } }]);
    try {
      const r = await campaignReport("tok", "7001", { since: "2026-01-01", until: "2026-01-07" });
      expect(r.total.spend).toBe(5);
      const u = new URL(m.calls[0].url);
      expect(u.pathname).toBe("/open_api/v1.3/report/integrated/get/");
      expect(u.searchParams.get("report_type")).toBe("BASIC");
      expect(u.searchParams.get("data_level")).toBe("AUCTION_CAMPAIGN");
      expect(JSON.parse(u.searchParams.get("dimensions") ?? "")).toEqual(["campaign_id"]);
      expect(JSON.parse(u.searchParams.get("metrics") ?? "")).toContain("spend");
      expect(u.searchParams.get("start_date")).toBe("2026-01-01");
      expect((m.calls[0].init?.headers as Record<string, string>)["Access-Token"]).toBe("tok");
    } finally {
      m.restore();
    }
  });

  test("rango de días en hora de Santiago (incluye hoy)", () => {
    expect(dateRange(7, new Date("2026-03-10T15:00:00Z"))).toEqual({ since: "2026-03-04", until: "2026-03-10" });
    // 02:00 UTC del 11 = aún día 10 en Santiago
    expect(dateRange(1, new Date("2026-03-11T02:00:00Z"))).toEqual({ since: "2026-03-10", until: "2026-03-10" });
  });

  test("perfil: suma métricas diarias, seguidores del último día; videos con fecha", () => {
    const p = mapBusinessProfile({
      username: "allister",
      metrics: [
        { date: "2026-01-01", video_views: "100", profile_views: 5, likes: 10, followers_count: 900 },
        { date: "2026-01-02", video_views: 50, profile_views: "3", likes: 2, followers_count: 910 },
      ],
    });
    expect(p).toMatchObject({ username: "allister", followers: 910, videoViews: 150, profileViews: 8, likes: 12 });
    const v = mapVideos([{ item_id: "v1", caption: "Hola", create_time: 1767225600, video_views: "42", likes: 3 }, { caption: "sin id" }]);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ id: "v1", views: 42, likes: 3, createdAt: "2026-01-01T00:00:00.000Z" });
  });
});
