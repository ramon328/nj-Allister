import crypto from "node:crypto";

/**
 * Cliente mínimo de la Graph API de Meta con fetch (sin SDK). Puro respecto de la base y del entorno:
 * recibe la configuración, así se prueba con fetch simulado. Lo que lee variables de entorno y la base
 * está en src/features/meta/server.ts (server-only).
 */

export const DEFAULT_GRAPH_VERSION = "v24.0";
export const META_CALLBACK_PATH = "/api/admin/meta/callback";
export const META_OAUTH_STATE_COOKIE = "allister_meta_oauth_state";
export const META_STATE_COOKIE_PATH = "/api/admin/meta";
const TIMEOUT_MS = 15_000;

/**
 * Permisos que se piden en el diálogo de Facebook Login.
 * Ojo: los permisos `instagram_business_*` son de "Instagram Login" (instagram.com/oauth) y Facebook Login los
 * rechaza ("Invalid Scopes"). Con Facebook Login sus equivalentes son instagram_basic / instagram_content_publish /
 * instagram_manage_insights. Se puede reemplazar la lista con META_OAUTH_SCOPES (separada por comas).
 */
export const DEFAULT_META_SCOPES = [
  "ads_management",
  "ads_read",
  "business_management",
  "pages_show_list",
  "pages_read_engagement",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_insights",
  "catalog_management",
  "instagram_shopping_tag_products",
] as const;

/** Permisos para etiquetar productos del catálogo en los posts (Instagram Shopping). */
export const TAG_SCOPES = ["catalog_management", "instagram_shopping_tag_products"] as const;

/** Permisos que habilitan publicar en Instagram (según el tipo de login con que se aprobó la app). */
export const PUBLISH_SCOPES = ["instagram_content_publish", "instagram_business_content_publish"] as const;

export type MetaConfig = { appId: string; appSecret: string; version: string };

export type MetaErrorCode = "not_configured" | "auth" | "permission" | "rate_limit" | "http" | "timeout" | "bad_response";

export class MetaError extends Error {
  constructor(
    public code: MetaErrorCode,
    message: string,
    public status?: number,
    public fbCode?: number,
  ) {
    super(message);
    this.name = "MetaError";
  }
}

/** ¿El token ya no sirve? (expiró, se cambió la contraseña, se quitó la app): hay que reconectar. */
export const isAuthError = (e: unknown): boolean => e instanceof MetaError && e.code === "auth";

export function graphBase(version: string): string {
  return `https://graph.facebook.com/${version}`;
}

/** Normaliza "v24.0" / "24.0" / "24" → "v24.0". Valor inválido → por defecto. */
export function normalizeVersion(raw: string | undefined | null): string {
  const v = (raw ?? "").trim().replace(/^v/i, "");
  if (/^\d{1,3}$/.test(v)) return `v${v}.0`;
  if (/^\d{1,3}\.\d$/.test(v)) return `v${v}`;
  return DEFAULT_GRAPH_VERSION;
}

export function parseScopes(raw: string | undefined | null): string[] {
  const list = (raw ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^[a-z_]{3,60}$/.test(s));
  return list.length ? [...new Set(list)] : [...DEFAULT_META_SCOPES];
}

/** appsecret_proof = HMAC-SHA256(token, app secret). Meta lo exige si la app tiene "Require App Secret". */
export function appSecretProof(token: string, appSecret: string): string {
  return crypto.createHmac("sha256", appSecret).update(token).digest("hex");
}

export function metaAuthUrl(
  cfg: Pick<MetaConfig, "appId" | "version">,
  opts: { redirectUri: string; state: string; scopes: readonly string[]; configId?: string | null },
): string {
  const params = new URLSearchParams({
    client_id: cfg.appId,
    redirect_uri: opts.redirectUri,
    state: opts.state,
    response_type: "code",
  });
  // "Inicio de sesión con Facebook para empresas": los permisos y activos vienen de la
  // configuración (config_id) creada en el panel de la app; no se envía `scope`.
  if (opts.configId && /^\d{5,30}$/.test(opts.configId)) {
    params.set("config_id", opts.configId);
    params.set("override_default_response_type", "true");
  } else {
    params.set("scope", opts.scopes.join(","));
    // Si ya autorizó antes y quitó algún permiso, vuelve a pedirlos.
    params.set("auth_type", "rerequest");
  }
  return `https://www.facebook.com/${cfg.version}/dialog/oauth?${params}`;
}

type GraphErrorBody = { error?: { message?: string; type?: string; code?: number; error_subcode?: number } };

function toMetaError(status: number, body: GraphErrorBody | null): MetaError {
  const err = body?.error;
  const code = err?.code;
  const msg = err?.message ?? `HTTP ${status}`;
  if (code === 190 || code === 102 || (err?.type === "OAuthException" && status === 401)) return new MetaError("auth", msg, status, code);
  if (code === 10 || code === 200 || (code !== undefined && code >= 200 && code < 300) || code === 3) return new MetaError("permission", msg, status, code);
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80004) return new MetaError("rate_limit", msg, status, code);
  return new MetaError("http", msg, status, code);
}

export type GraphParams = Record<string, string | number | boolean | undefined>;

/**
 * Llamada a la Graph API. GET lleva los parámetros en la URL; POST/DELETE en el cuerpo (form-urlencoded),
 * así el token no queda en URLs de escritura. Siempre agrega appsecret_proof.
 */
export async function graphRequest<T>(
  cfg: MetaConfig,
  token: string,
  path: string,
  opts: { method?: "GET" | "POST" | "DELETE"; params?: GraphParams } = {},
): Promise<T> {
  const method = opts.method ?? "GET";
  const all = new URLSearchParams();
  for (const [k, v] of Object.entries(opts.params ?? {})) if (v !== undefined) all.set(k, String(v));
  all.set("access_token", token);
  all.set("appsecret_proof", appSecretProof(token, cfg.appSecret));
  const url = `${graphBase(cfg.version)}/${path.replace(/^\/+/, "")}`;
  let res: Response;
  try {
    res =
      method === "GET"
        ? await fetch(`${url}?${all}`, { method, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" })
        : await fetch(url, { method, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: all, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch (e) {
    throw new MetaError("timeout", e instanceof Error ? e.message : "Sin respuesta de Meta");
  }
  const data = (await res.json().catch(() => null)) as (T & GraphErrorBody) | null;
  if (!res.ok || !data || data.error) throw toMetaError(res.status, data);
  return data;
}

/* ---------------------------------------------------------------- OAuth */

type TokenResponse = { access_token?: string; token_type?: string; expires_in?: number };

async function oauthToken(cfg: MetaConfig, params: Record<string, string>): Promise<TokenResponse> {
  const q = new URLSearchParams({ client_id: cfg.appId, client_secret: cfg.appSecret, ...params });
  let res: Response;
  try {
    res = await fetch(`${graphBase(cfg.version)}/oauth/access_token?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch (e) {
    throw new MetaError("timeout", e instanceof Error ? e.message : "Sin respuesta de Meta");
  }
  const data = (await res.json().catch(() => null)) as (TokenResponse & GraphErrorBody) | null;
  if (!res.ok || !data || data.error) throw toMetaError(res.status, data);
  if (!data.access_token) throw new MetaError("bad_response", "Meta no entregó un token.");
  return data;
}

export type MetaLogin = { token: string; expiresAt: string | null; userId: string; userName: string; scopes: string[] };

/**
 * code → token corto → token de larga duración (~60 días) → usuario y permisos concedidos.
 * `now` se inyecta para poder probar las fechas.
 */
export async function exchangeCodeForLongLivedToken(cfg: MetaConfig, code: string, redirectUri: string, now: number = Date.now()): Promise<MetaLogin> {
  const short = await oauthToken(cfg, { redirect_uri: redirectUri, code });
  const long = await oauthToken(cfg, { grant_type: "fb_exchange_token", fb_exchange_token: short.access_token as string });
  const token = long.access_token as string;
  const expiresIn = long.expires_in ?? null;
  const [me, perms] = await Promise.all([
    graphRequest<{ id?: string; name?: string }>(cfg, token, "me", { params: { fields: "id,name" } }),
    graphRequest<{ data?: Array<{ permission?: string; status?: string }> }>(cfg, token, "me/permissions"),
  ]);
  if (!me.id) throw new MetaError("bad_response", "Meta no entregó el usuario.");
  return {
    token,
    // Sin expires_in: Meta no informó vencimiento (p. ej. token sin expiración); se asume 60 días para avisar a tiempo.
    expiresAt: new Date(now + (expiresIn && expiresIn > 0 ? expiresIn : 60 * 86_400) * 1000).toISOString(),
    userId: me.id,
    userName: me.name ?? "",
    scopes: (perms.data ?? []).filter((p) => p.status === "granted" && p.permission).map((p) => p.permission as string),
  };
}

/** Quita la autorización de la app (DELETE /me/permissions). Si el token ya no servía, no es error. */
export async function revokeMetaToken(cfg: MetaConfig, token: string): Promise<boolean> {
  try {
    await graphRequest<{ success?: boolean }>(cfg, token, "me/permissions", { method: "DELETE" });
    return true;
  } catch (e) {
    console.error("[meta] revocar", e instanceof Error ? e.message : e);
    return false;
  }
}
