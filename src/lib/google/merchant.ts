/**
 * Cliente mínimo de la Google Merchant API v1 con fetch (sin googleapis). Puro respecto de la base y del entorno:
 * recibe el access token, así se prueba con fetch simulado. Lo que lee la base está en src/features/google/server.ts.
 * Docs: https://developers.google.com/merchant/api/reference/rest
 */

export const MERCHANT_SCOPE = "https://www.googleapis.com/auth/content";
/** openid + email: para saber qué cuenta de Google se conectó. */
export const MERCHANT_SCOPES = ["openid", "email", MERCHANT_SCOPE] as const;
export const GOOGLE_CALLBACK_PATH = "/api/admin/google/callback";
export const GOOGLE_OAUTH_STATE_COOKIE = "allister_google_merchant_state";
export const GOOGLE_STATE_COOKIE_PATH = "/api/admin/google";

const BASE = "https://merchantapi.googleapis.com";
const TIMEOUT_MS = 15_000;

/** Fuente de datos que crea la tienda: Chile, español. feedLabel y contentLanguage no se pueden cambiar después. */
export const FEED_LABEL = "CL";
export const FEED_LANGUAGE = "es";
export const FEED_COUNTRY = "CL";
/** Feed de productos de la tienda (src/app/feeds/google.xml). */
export const FEED_PATH = "/feeds/google.xml";
export const FEED_DISPLAY_NAME = "Tienda Allister (feed automático)";

export type MerchantErrorCode = "auth" | "not_registered" | "api_disabled" | "permission" | "rate_limit" | "not_found" | "http" | "timeout" | "bad_response";

export class MerchantError extends Error {
  constructor(
    public code: MerchantErrorCode,
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "MerchantError";
  }
}

/** ¿El token ya no sirve? Ojo: "proyecto no registrado" también llega como 401 pero NO es de token. */
export const isMerchantAuthError = (e: unknown): boolean => e instanceof MerchantError && e.code === "auth";

type ErrorBody = { error?: { code?: number; message?: string; status?: string; details?: Array<{ reason?: string }> } };

export function toMerchantError(status: number, body: ErrorBody | null): MerchantError {
  const err = body?.error;
  const msg = err?.message ?? `HTTP ${status}`;
  const reasons = (err?.details ?? []).map((d) => d.reason ?? "");
  if (/not registered/i.test(msg) || /GCP project/i.test(msg)) return new MerchantError("not_registered", msg, status);
  if (reasons.includes("SERVICE_DISABLED") || /has not been used in project|API .* is disabled/i.test(msg)) return new MerchantError("api_disabled", msg, status);
  if (status === 401) return new MerchantError("auth", msg, status);
  if (status === 403) return new MerchantError("permission", msg, status);
  if (status === 404) return new MerchantError("not_found", msg, status);
  if (status === 429) return new MerchantError("rate_limit", msg, status);
  return new MerchantError("http", msg, status);
}

export async function merchantRequest<T>(token: string, path: string, opts: { method?: "GET" | "POST" | "PATCH"; query?: Record<string, string | number | undefined>; body?: unknown } = {}): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) q.set(k, String(v));
  const url = `${BASE}/${path.replace(/^\/+/, "")}${q.size ? `?${q}` : ""}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    throw new MerchantError("timeout", e instanceof Error ? e.message : "Sin respuesta de Google");
  }
  const data = (await res.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!res.ok || data?.error) throw toMerchantError(res.status, data);
  return (data ?? {}) as T;
}

const idOf = (name: string | undefined) => (name ?? "").split("/").pop() ?? "";

/* ---------------------------------------------------------------- cuentas */

export type MerchantAccount = { id: string; name: string; test: boolean };

/** Cuentas de Merchant Center a las que tiene acceso el usuario conectado. */
export async function listMerchantAccounts(token: string): Promise<MerchantAccount[]> {
  const out: MerchantAccount[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 5; i++) {
    const r = await merchantRequest<{ accounts?: Array<{ name?: string; accountId?: string; accountName?: string; testAccount?: boolean }>; nextPageToken?: string }>(token, "accounts/v1/accounts", { query: { pageSize: 250, pageToken } });
    for (const a of r.accounts ?? []) {
      const id = a.accountId ?? idOf(a.name);
      if (/^\d{1,20}$/.test(id)) out.push({ id, name: a.accountName ?? id, test: Boolean(a.testAccount) });
    }
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  return out;
}

/**
 * Registra el proyecto de Google Cloud (el del ID de cliente OAuth) en la cuenta de Merchant Center. Obligatorio
 * una vez antes de usar la API. Requiere que el usuario conectado sea administrador de la cuenta.
 */
export async function registerGcp(token: string, merchantId: string, developerEmail: string): Promise<void> {
  await merchantRequest(token, `accounts/v1/accounts/${merchantId}/developerRegistration:registerGcp`, { method: "POST", body: { developerEmail } });
}

/* ---------------------------------------------------------------- fuentes de datos */

export type MerchantDataSource = { id: string; name: string; fetchUri: string | null; primary: boolean; feedLabel: string | null; frequency: string | null };

type RawDataSource = {
  name?: string;
  dataSourceId?: string;
  displayName?: string;
  primaryProductDataSource?: { feedLabel?: string; contentLanguage?: string };
  fileInput?: { fetchSettings?: { fetchUri?: string; frequency?: string; enabled?: boolean } };
};

const mapDataSource = (d: RawDataSource): MerchantDataSource => ({
  id: d.dataSourceId ?? idOf(d.name),
  name: d.displayName ?? d.dataSourceId ?? idOf(d.name),
  fetchUri: d.fileInput?.fetchSettings?.fetchUri ?? null,
  primary: Boolean(d.primaryProductDataSource),
  feedLabel: d.primaryProductDataSource?.feedLabel ?? null,
  frequency: d.fileInput?.fetchSettings?.frequency ?? null,
});

export async function listDataSources(token: string, merchantId: string): Promise<MerchantDataSource[]> {
  const r = await merchantRequest<{ dataSources?: RawDataSource[] }>(token, `datasources/v1/accounts/${merchantId}/dataSources`, { query: { pageSize: 100 } });
  return (r.dataSources ?? []).map(mapDataSource).filter((d) => /^\d{1,30}$/.test(d.id));
}

/** Body de la fuente principal que descarga el feed de la tienda todos los días (03:00 Santiago). */
export function feedDataSourceBody(fetchUri: string) {
  return {
    displayName: FEED_DISPLAY_NAME,
    primaryProductDataSource: { contentLanguage: FEED_LANGUAGE, feedLabel: FEED_LABEL, countries: [FEED_COUNTRY] },
    fileInput: { fetchSettings: { enabled: true, frequency: "FREQUENCY_DAILY", timeOfDay: { hours: 3 }, timeZone: "America/Santiago", fetchUri } },
  };
}

export async function createFeedDataSource(token: string, merchantId: string, fetchUri: string): Promise<MerchantDataSource> {
  if (!/^https:\/\//.test(fetchUri)) throw new MerchantError("bad_response", "La URL del feed debe ser https pública.");
  const r = await merchantRequest<RawDataSource>(token, `datasources/v1/accounts/${merchantId}/dataSources`, { method: "POST", body: feedDataSourceBody(fetchUri) });
  const ds = mapDataSource(r);
  if (!ds.id) throw new MerchantError("bad_response", "Google no entregó la fuente de datos.");
  return ds;
}

/** Pide a Google descargar el feed ahora (Google recomienda no más de una vez al día). */
export async function fetchDataSourceNow(token: string, merchantId: string, dataSourceId: string): Promise<void> {
  await merchantRequest(token, `datasources/v1/accounts/${merchantId}/dataSources/${dataSourceId}:fetch`, { method: "POST", body: {} });
}

export type MerchantFileUpload = { state: string; uploadTime: string | null; itemsTotal: number; itemsCreated: number; itemsUpdated: number; issues: Array<{ title: string; description: string; severity: string; count: number }> };

export async function latestFileUpload(token: string, merchantId: string, dataSourceId: string): Promise<MerchantFileUpload> {
  const r = await merchantRequest<{
    processingState?: string;
    uploadTime?: string;
    itemsTotal?: string;
    itemsCreated?: string;
    itemsUpdated?: string;
    issues?: Array<{ title?: string; description?: string; severity?: string; count?: string }>;
  }>(token, `datasources/v1/accounts/${merchantId}/dataSources/${dataSourceId}/fileUploads/latest`);
  return {
    state: r.processingState ?? "",
    uploadTime: r.uploadTime ?? null,
    itemsTotal: Number(r.itemsTotal ?? 0) || 0,
    itemsCreated: Number(r.itemsCreated ?? 0) || 0,
    itemsUpdated: Number(r.itemsUpdated ?? 0) || 0,
    issues: (r.issues ?? []).slice(0, 20).map((i) => ({ title: i.title ?? "", description: i.description ?? "", severity: i.severity ?? "", count: Number(i.count ?? 0) || 0 })),
  };
}

/* ---------------------------------------------------------------- estado de productos */

export type ProductIssue = { description: string; detail: string; severity: string; count: number; documentation: string | null };
export type ProductStatusCounts = { active: number; pending: number; disapproved: number; expiring: number; issues: ProductIssue[] };

/** Totales de productos (aprobados / pendientes / rechazados) en Chile y los problemas más frecuentes. */
export async function productStatusCounts(token: string, merchantId: string): Promise<ProductStatusCounts> {
  const r = await merchantRequest<{
    aggregateProductStatuses?: Array<{
      reportingContext?: string;
      country?: string;
      stats?: { activeCount?: string; pendingCount?: string; disapprovedCount?: string; expiringCount?: string };
      itemLevelIssues?: Array<{ description?: string; detail?: string; severity?: string; productCount?: string; documentationUri?: string }>;
    }>;
  }>(token, `issueresolution/v1/accounts/${merchantId}/aggregateProductStatuses`, { query: { filter: `country = "${FEED_COUNTRY}"`, pageSize: 50 } });
  const rows = r.aggregateProductStatuses ?? [];
  // Varios contextos (anuncios de Shopping, fichas gratuitas…): se toma el más exigente para no inflar "activos".
  const row = rows.find((x) => x.reportingContext === "SHOPPING_ADS") ?? rows.find((x) => x.reportingContext === "FREE_LISTINGS") ?? rows[0];
  const n = (v: string | undefined) => Number(v ?? 0) || 0;
  return {
    active: n(row?.stats?.activeCount),
    pending: n(row?.stats?.pendingCount),
    disapproved: n(row?.stats?.disapprovedCount),
    expiring: n(row?.stats?.expiringCount),
    issues: (row?.itemLevelIssues ?? [])
      .map((i) => ({ description: i.description ?? "", detail: i.detail ?? "", severity: i.severity ?? "", count: n(i.productCount), documentation: i.documentationUri ?? null }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
  };
}
