/**
 * Cliente mínimo de TikTok API for Business (v1.3) con fetch, sin SDK.
 * Puro respecto de la base y del entorno: recibe la configuración, así se prueba con fetch simulado.
 * Lo que lee variables de entorno y la base está en ./server.ts (server-only).
 *
 * Dos autorizaciones distintas (ambas con la misma app de business-api.tiktok.com):
 *  - Anunciante (Marketing API): portal/auth → auth_code → /oauth2/access_token/ → token + advertiser_ids.
 *  - Cuenta de TikTok (orgánico, "TikTok Accounts"): tiktok.com/v2/auth/authorize → code →
 *    /tt_user/oauth2/token/ → access_token (24 h) + refresh_token (365 d) + open_id (= business_id).
 */

export const TIKTOK_API_BASE = "https://business-api.tiktok.com/open_api/v1.3";
export const TIKTOK_CALLBACK_PATH = "/api/admin/tiktok/callback";
export const TIKTOK_OAUTH_STATE_COOKIE = "allister_tiktok_oauth_state";
export const TIKTOK_STATE_COOKIE_PATH = "/api/admin/tiktok";
const TIMEOUT_MS = 15_000;

/** Permisos de cuenta de TikTok que se piden (deben estar habilitados en la app). Reemplazables con TIKTOK_ACCOUNT_SCOPES. */
export const DEFAULT_ACCOUNT_SCOPES = ["user.info.basic", "user.info.username", "user.info.stats", "user.insights", "video.list", "video.insights"] as const;

export type TikTokConfig = { appId: string; appSecret: string };
export type TikTokFlow = "ads" | "account";

export type TikTokErrorCode = "not_configured" | "auth" | "permission" | "rate_limit" | "http" | "timeout" | "bad_response";

export class TikTokError extends Error {
  constructor(
    public code: TikTokErrorCode,
    message: string,
    public apiCode?: number,
  ) {
    super(message);
    this.name = "TikTokError";
  }
}

export const isTikTokAuthError = (e: unknown): boolean => e instanceof TikTokError && e.code === "auth";

/**
 * Códigos de error de la API (cuerpo `{ code, message }`, code 0 = OK).
 * 401xx de token: vencido / revocado / vacío → reconectar. 40001-40003: sin permiso. 40100 y 40133: demasiadas consultas.
 */
export function toTikTokError(apiCode: number | undefined, message: string | undefined, status = 200): TikTokError {
  const msg = message || `HTTP ${status}`;
  if (status === 401 || (apiCode !== undefined && [40102, 40104, 40105, 40106, 40107, 40108].includes(apiCode))) return new TikTokError("auth", msg, apiCode);
  if (status === 403 || (apiCode !== undefined && [40001, 40003, 40007].includes(apiCode))) return new TikTokError("permission", msg, apiCode);
  if (status === 429 || apiCode === 40100 || apiCode === 40133) return new TikTokError("rate_limit", msg, apiCode);
  return new TikTokError("http", msg, apiCode);
}

export function parseAccountScopes(raw: string | undefined | null): string[] {
  const list = (raw ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^[a-z][a-z0-9_.]{2,60}$/.test(s));
  return list.length ? [...new Set(list)] : [...DEFAULT_ACCOUNT_SCOPES];
}

/** URL de autorización del anunciante (los permisos se eligen en la app, no en la URL). */
export function adsAuthUrl(cfg: Pick<TikTokConfig, "appId">, opts: { redirectUri: string; state: string }): string {
  const params = new URLSearchParams({ app_id: cfg.appId, state: opts.state, redirect_uri: opts.redirectUri });
  return `https://business-api.tiktok.com/portal/auth?${params}`;
}

/** URL de autorización de la cuenta de TikTok (Business Account) para estadísticas orgánicas. */
export function accountAuthUrl(cfg: Pick<TikTokConfig, "appId">, opts: { redirectUri: string; state: string; scopes: readonly string[] }): string {
  const params = new URLSearchParams({ client_key: cfg.appId, scope: opts.scopes.join(","), response_type: "code", redirect_uri: opts.redirectUri, state: opts.state });
  return `https://www.tiktok.com/v2/auth/authorize/?${params}`;
}

type Envelope<T> = { code?: number; message?: string; request_id?: string; data?: T };

export type QueryValue = string | number | readonly string[] | undefined;

/** GET/POST a la API. Arreglos en GET van como JSON (así los pide TikTok: fields=["a","b"]). */
export async function tiktokRequest<T>(path: string, opts: { method?: "GET" | "POST"; token?: string; query?: Record<string, QueryValue>; body?: Record<string, unknown> } = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v === undefined) continue;
    q.set(k, Array.isArray(v) ? JSON.stringify(v) : String(v));
  }
  const url = `${TIKTOK_API_BASE}/${path.replace(/^\/+/, "")}${q.size ? `?${q}` : ""}`;
  const headers: Record<string, string> = {};
  if (opts.token) headers["Access-Token"] = opts.token;
  if (opts.body) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: opts.body ? JSON.stringify(opts.body) : undefined, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch (e) {
    throw new TikTokError("timeout", e instanceof Error ? e.message : "Sin respuesta de TikTok");
  }
  const json = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !json || (json.code !== undefined && json.code !== 0)) throw toTikTokError(json?.code, json?.message, res.status);
  if (json.data === undefined || json.data === null) throw new TikTokError("bad_response", "TikTok no entregó datos.");
  return json.data;
}

/* ---------------------------------------------------------------- OAuth: anunciante */

export type AdsLogin = { token: string; advertiserIds: string[]; scopes: string[]; refreshToken: string | null; expiresAt: string | null };

const toIdList = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)).filter((x) => /^[0-9]{1,30}$/.test(x)) : []);
const toStrList = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)).slice(0, 80) : []);

export async function exchangeAdsAuthCode(cfg: TikTokConfig, authCode: string, now: number = Date.now()): Promise<AdsLogin> {
  const data = await tiktokRequest<{ access_token?: string; advertiser_ids?: unknown; scope?: unknown; refresh_token?: string; access_token_expire_in?: number; expires_in?: number }>("oauth2/access_token/", {
    method: "POST",
    body: { app_id: cfg.appId, secret: cfg.appSecret, auth_code: authCode },
  });
  if (!data.access_token) throw new TikTokError("bad_response", "TikTok no entregó un token.");
  const expiresIn = data.access_token_expire_in ?? data.expires_in;
  return {
    token: data.access_token,
    advertiserIds: toIdList(data.advertiser_ids),
    scopes: toStrList(data.scope),
    refreshToken: data.refresh_token ?? null,
    // Los tokens de anunciante normalmente no vencen; si TikTok informa vencimiento, se guarda.
    expiresAt: expiresIn && expiresIn > 0 ? new Date(now + expiresIn * 1000).toISOString() : null,
  };
}

export type Advertiser = { id: string; name: string; currency: string | null; timezone: string | null };

/** Cuentas publicitarias autorizadas por el token (nombres) + moneda/zona horaria. */
export async function listAdvertisers(cfg: TikTokConfig, token: string): Promise<Advertiser[]> {
  const list = await tiktokRequest<{ list?: Array<{ advertiser_id?: string | number; advertiser_name?: string }> }>("oauth2/advertiser/get/", {
    token,
    query: { app_id: cfg.appId, secret: cfg.appSecret },
  });
  const base = (list.list ?? []).filter((a) => a.advertiser_id !== undefined).map((a) => ({ id: String(a.advertiser_id), name: a.advertiser_name ?? String(a.advertiser_id) }));
  if (!base.length) return [];
  let info: Array<{ advertiser_id?: string | number; currency?: string; timezone?: string }> = [];
  try {
    const r = await tiktokRequest<{ list?: typeof info }>("advertiser/info/", { token, query: { advertiser_ids: base.slice(0, 100).map((a) => a.id), fields: ["advertiser_id", "name", "currency", "timezone"] } });
    info = r.list ?? [];
  } catch {
    /* sin permiso de información de cuenta: se muestra sin moneda */
  }
  return base.map((a) => {
    const i = info.find((x) => String(x.advertiser_id) === a.id);
    return { ...a, currency: i?.currency ?? null, timezone: i?.timezone ?? null };
  });
}

/** Revoca el token de anunciante. Si ya no servía, no es error. */
export async function revokeAdsToken(cfg: TikTokConfig, token: string): Promise<boolean> {
  try {
    await tiktokRequest<unknown>("oauth2/revoke_token/", { method: "POST", token, body: { app_id: cfg.appId, secret: cfg.appSecret, access_token: token } });
    return true;
  } catch (e) {
    console.error("[tiktok] revocar anunciante", e instanceof Error ? e.message : e);
    return false;
  }
}

/* ---------------------------------------------------------------- OAuth: cuenta de TikTok */

export type AccountLogin = { token: string; refreshToken: string; openId: string; scopes: string[]; expiresAt: string; refreshExpiresAt: string | null };

type AccountTokenData = { access_token?: string; refresh_token?: string; open_id?: string; scope?: string; expires_in?: number; refresh_token_expires_in?: number };

function toAccountLogin(d: AccountTokenData, now: number): AccountLogin {
  if (!d.access_token || !d.refresh_token || !d.open_id) throw new TikTokError("bad_response", "TikTok no entregó el token de la cuenta.");
  return {
    token: d.access_token,
    refreshToken: d.refresh_token,
    openId: d.open_id,
    scopes: (d.scope ?? "").split(/[\s,]+/).filter(Boolean).slice(0, 60),
    expiresAt: new Date(now + (d.expires_in && d.expires_in > 0 ? d.expires_in : 86_400) * 1000).toISOString(),
    refreshExpiresAt: d.refresh_token_expires_in ? new Date(now + d.refresh_token_expires_in * 1000).toISOString() : null,
  };
}

export async function exchangeAccountCode(cfg: TikTokConfig, code: string, redirectUri: string, now: number = Date.now()): Promise<AccountLogin> {
  const d = await tiktokRequest<AccountTokenData>("tt_user/oauth2/token/", {
    method: "POST",
    body: { client_id: cfg.appId, client_secret: cfg.appSecret, grant_type: "authorization_code", auth_code: code, redirect_uri: redirectUri },
  });
  return toAccountLogin(d, now);
}

export async function refreshAccountToken(cfg: TikTokConfig, refreshToken: string, now: number = Date.now()): Promise<AccountLogin> {
  const d = await tiktokRequest<AccountTokenData>("tt_user/oauth2/refresh_token/", {
    method: "POST",
    body: { client_id: cfg.appId, client_secret: cfg.appSecret, grant_type: "refresh_token", refresh_token: refreshToken },
  });
  return toAccountLogin(d, now);
}

export async function revokeAccountToken(cfg: TikTokConfig, token: string): Promise<boolean> {
  try {
    await tiktokRequest<unknown>("tt_user/oauth2/revoke/", { method: "POST", body: { client_id: cfg.appId, client_secret: cfg.appSecret, access_token: token } });
    return true;
  } catch (e) {
    console.error("[tiktok] revocar cuenta", e instanceof Error ? e.message : e);
    return false;
  }
}

/* ---------------------------------------------------------------- Reportes de anuncios */

export type DateRange = { since: string; until: string };

/** Últimos `days` días (incluye hoy) en hora de Santiago, formato YYYY-MM-DD. */
export function dateRange(days: number, now: Date = new Date()): DateRange {
  const fmt = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return { since: fmt(new Date(now.getTime() - (days - 1) * 86_400_000)), until: fmt(now) };
}

export const REPORT_METRICS = ["campaign_name", "spend", "impressions", "clicks", "ctr", "conversion", "complete_payment", "total_complete_payment_rate"] as const;

export type AdsTotals = { spend: number; impressions: number; clicks: number; ctr: number; conversions: number; purchases: number; purchaseValue: number };
export type CampaignRow = AdsTotals & { id: string; name: string };

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number.parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
};

type ReportRow = { dimensions?: { campaign_id?: string | number }; metrics?: Record<string, string | number | null | undefined> };

/** Filas del reporte → campañas ordenadas por gasto + totales (CTR se recalcula sobre los totales). */
export function mapCampaignReport(rows: ReportRow[]): { total: AdsTotals; campaigns: CampaignRow[] } {
  const campaigns: CampaignRow[] = rows.map((r) => {
    const m = r.metrics ?? {};
    const impressions = num(m.impressions);
    const clicks = num(m.clicks);
    return {
      id: String(r.dimensions?.campaign_id ?? ""),
      name: String(m.campaign_name ?? r.dimensions?.campaign_id ?? "Campaña"),
      spend: num(m.spend),
      impressions,
      clicks,
      ctr: impressions ? (clicks / impressions) * 100 : num(m.ctr),
      conversions: num(m.conversion),
      purchases: num(m.complete_payment),
      purchaseValue: num(m.total_complete_payment_rate),
    };
  });
  campaigns.sort((a, b) => b.spend - a.spend);
  const total = campaigns.reduce<AdsTotals>(
    (t, c) => ({ spend: t.spend + c.spend, impressions: t.impressions + c.impressions, clicks: t.clicks + c.clicks, ctr: 0, conversions: t.conversions + c.conversions, purchases: t.purchases + c.purchases, purchaseValue: t.purchaseValue + c.purchaseValue }),
    { spend: 0, impressions: 0, clicks: 0, ctr: 0, conversions: 0, purchases: 0, purchaseValue: 0 },
  );
  total.ctr = total.impressions ? (total.clicks / total.impressions) * 100 : 0;
  return { total, campaigns };
}

/** Reporte integrado BASIC por campaña (subasta) en el rango. */
export async function campaignReport(token: string, advertiserId: string, range: DateRange): Promise<{ total: AdsTotals; campaigns: CampaignRow[] }> {
  const data = await tiktokRequest<{ list?: ReportRow[] }>("report/integrated/get/", {
    token,
    query: {
      advertiser_id: advertiserId,
      report_type: "BASIC",
      data_level: "AUCTION_CAMPAIGN",
      dimensions: ["campaign_id"],
      metrics: REPORT_METRICS,
      start_date: range.since,
      end_date: range.until,
      page: 1,
      page_size: 200,
    },
  });
  return mapCampaignReport(data.list ?? []);
}

/* ---------------------------------------------------------------- Cuenta de TikTok (orgánico) */

export type ProfileStats = { username: string | null; displayName: string | null; avatar: string | null; followers: number | null; profileViews: number; videoViews: number; likes: number; comments: number; shares: number };
export type TikTokVideo = { id: string; caption: string; createdAt: string | null; thumbnail: string | null; url: string | null; views: number; likes: number; comments: number; shares: number };

type DailyMetric = Record<string, string | number | null | undefined>;
export type BusinessData = { username?: string; display_name?: string; profile_image?: string; followers_count?: number | string; metrics?: DailyMetric[]; [metric: string]: unknown };

/** /business/get/ → perfil + suma de las métricas diarias del rango (seguidores: el valor más reciente). */
export function mapBusinessProfile(d: BusinessData): ProfileStats {
  const daily = Array.isArray(d.metrics) ? d.metrics : [];
  const sum = (k: string) => (daily.length ? daily.reduce((n, m) => n + num(m[k]), 0) : num(d[k]));
  const lastFollowers = [...daily].reverse().find((m) => m.followers_count !== undefined && m.followers_count !== null)?.followers_count;
  const followers = d.followers_count ?? lastFollowers;
  return {
    username: d.username ?? null,
    displayName: d.display_name ?? null,
    avatar: typeof d.profile_image === "string" ? d.profile_image : null,
    followers: followers === undefined || followers === null ? null : num(followers),
    profileViews: sum("profile_views"),
    videoViews: sum("video_views"),
    likes: sum("likes"),
    comments: sum("comments"),
    shares: sum("shares"),
  };
}

export async function businessProfile(token: string, businessId: string, range: DateRange): Promise<ProfileStats> {
  const d = await tiktokRequest<BusinessData>("business/get/", {
    token,
    query: {
      business_id: businessId,
      start_date: range.since,
      end_date: range.until,
      fields: ["username", "display_name", "profile_image", "followers_count", "profile_views", "video_views", "likes", "comments", "shares"],
    },
  });
  return mapBusinessProfile(d);
}

type VideoData = { item_id?: string; caption?: string; create_time?: number | string; thumbnail_url?: string; share_url?: string; video_views?: number | string; likes?: number | string; comments?: number | string; shares?: number | string };

export function mapVideos(list: VideoData[]): TikTokVideo[] {
  return list
    .filter((v) => v.item_id)
    .map((v) => {
      const t = num(v.create_time);
      return {
        id: String(v.item_id),
        caption: (v.caption ?? "").slice(0, 300),
        createdAt: t ? new Date(t * 1000).toISOString() : null,
        thumbnail: v.thumbnail_url ?? null,
        url: v.share_url ?? null,
        views: num(v.video_views),
        likes: num(v.likes),
        comments: num(v.comments),
        shares: num(v.shares),
      };
    });
}

export async function businessVideos(token: string, businessId: string, max = 12): Promise<TikTokVideo[]> {
  const d = await tiktokRequest<{ videos?: VideoData[] }>("business/video/list/", {
    token,
    query: { business_id: businessId, max_count: max, fields: ["item_id", "caption", "create_time", "thumbnail_url", "share_url", "video_views", "likes", "comments", "shares"] },
  });
  return mapVideos(d.videos ?? []);
}
