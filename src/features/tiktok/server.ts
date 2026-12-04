import "server-only";
import { unstable_cache } from "next/cache";
import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret, tokenKeyConfigured, type KeyEnv } from "@/lib/mail/crypto";
import type { TikTokConnectionRow } from "@/lib/supabase/database.types";
import {
  businessProfile,
  businessVideos,
  campaignReport,
  dateRange,
  isTikTokAuthError,
  listAdvertisers,
  parseAccountScopes,
  refreshAccountToken,
  TIKTOK_CALLBACK_PATH,
  TikTokError,
  type AdsTotals,
  type Advertiser,
  type CampaignRow,
  type DateRange,
  type ProfileStats,
  type TikTokConfig,
  type TikTokVideo,
} from "./api";

/* Conexión con TikTok: configuración (env), fila única tiktok_connection y lecturas con caché de ~5 min. */

export const TIKTOK_TAG = "tiktok-connection";
export const TIKTOK_KEY: KeyEnv = ["TIKTOK_TOKEN_KEY", "MAIL_TOKEN_KEY"];
const CACHE_SECONDS = 300;

export type TikTokSetup = { cfg: TikTokConfig | null; missing: string[]; keyReady: boolean; accountScopes: string[] };

export function tiktokSetup(): TikTokSetup {
  const appId = process.env.TIKTOK_APP_ID?.trim() ?? "";
  const appSecret = process.env.TIKTOK_APP_SECRET?.trim() ?? "";
  const missing = [!appId && "TIKTOK_APP_ID", !appSecret && "TIKTOK_APP_SECRET"].filter((x): x is string => Boolean(x));
  return { cfg: missing.length ? null : { appId, appSecret }, missing, keyReady: tokenKeyConfigured(TIKTOK_KEY), accountScopes: parseAccountScopes(process.env.TIKTOK_ACCOUNT_SCOPES) };
}

export function requireTikTokConfig(): TikTokConfig {
  const { cfg, missing } = tiktokSetup();
  if (!cfg) throw new TikTokError("not_configured", `Falta ${missing.join(" y ")}`);
  return cfg;
}

/** Igual que Meta: en producción NEXT_PUBLIC_SITE_URL; en desarrollo el origen real (localhost:3005). */
export function tiktokRedirectUri(requestOrigin?: string | null): string {
  const base = process.env.NODE_ENV !== "production" && requestOrigin ? requestOrigin.replace(/\/+$/, "") : publicEnv.siteUrl;
  return `${base}${TIKTOK_CALLBACK_PATH}`;
}

type SecretCol = "ads_token_enc" | "ads_refresh_token_enc" | "account_token_enc" | "account_refresh_token_enc";
export type TikTokConnection = Omit<TikTokConnectionRow, SecretCol> & { hasAdsToken: boolean; hasAccountToken: boolean };

/** Fila de conexión (service role; el llamador ya verificó admin). Los tokens no salen de aquí. */
export async function getTikTokConnection(): Promise<{ conn: TikTokConnection | null; loadError: boolean }> {
  const { data, error } = await createAdminClient().from("tiktok_connection").select("*").eq("id", true).maybeSingle();
  if (error) {
    console.error("[tiktok] conexión", error.message);
    return { conn: null, loadError: true };
  }
  if (!data) return { conn: null, loadError: false };
  const { ads_token_enc, ads_refresh_token_enc, account_token_enc, account_refresh_token_enc, ...rest } = data;
  void ads_refresh_token_enc;
  void account_refresh_token_enc;
  return { conn: { ...rest, hasAdsToken: Boolean(ads_token_enc), hasAccountToken: Boolean(account_token_enc) }, loadError: false };
}

function decrypt(enc: string | null | undefined): string | null {
  if (!enc) return null;
  try {
    return decryptSecret(enc, TIKTOK_KEY);
  } catch (e) {
    console.error("[tiktok] token ilegible", e instanceof Error ? e.message : e);
    return null;
  }
}

export const encryptTikTok = (plain: string) => encryptSecret(plain, TIKTOK_KEY);
export const decryptTikTok = decrypt;

export async function markNeedsReconnect(flow: "ads" | "account", message: string): Promise<void> {
  const patch = flow === "ads" ? { ads_needs_reconnect: true, ads_last_error: message.slice(0, 500) } : { account_needs_reconnect: true, account_last_error: message.slice(0, 500) };
  const { error } = await createAdminClient().from("tiktok_connection").update(patch).eq("id", true);
  if (error) console.error("[tiktok] marcar reconexión", error.message);
}

async function adsToken(): Promise<string> {
  const { data } = await createAdminClient().from("tiktok_connection").select("ads_token_enc").eq("id", true).maybeSingle();
  const t = decrypt(data?.ads_token_enc);
  if (!t) throw new TikTokError("auth", "No hay una cuenta publicitaria de TikTok conectada.");
  return t;
}

/** Token de la cuenta de TikTok; si vence en menos de 5 min se renueva con el refresh token y se guarda. */
async function accountToken(cfg: TikTokConfig): Promise<{ token: string; openId: string }> {
  const db = createAdminClient();
  const { data } = await db.from("tiktok_connection").select("account_token_enc, account_refresh_token_enc, account_token_expires_at, account_open_id").eq("id", true).maybeSingle();
  const token = decrypt(data?.account_token_enc);
  const openId = data?.account_open_id;
  if (!token || !openId) throw new TikTokError("auth", "No hay una cuenta de TikTok conectada.");
  const exp = data?.account_token_expires_at ? Date.parse(data.account_token_expires_at) : 0;
  if (exp - Date.now() > 5 * 60_000) return { token, openId };
  const refresh = decrypt(data?.account_refresh_token_enc);
  if (!refresh) throw new TikTokError("auth", "La sesión de la cuenta de TikTok venció.");
  const r = await refreshAccountToken(cfg, refresh);
  const { error } = await db
    .from("tiktok_connection")
    .update({ account_token_enc: encryptTikTok(r.token), account_refresh_token_enc: encryptTikTok(r.refreshToken), account_token_expires_at: r.expiresAt, account_refresh_expires_at: r.refreshExpiresAt, account_needs_reconnect: false, account_last_error: null })
    .eq("id", true);
  if (error) console.error("[tiktok] guardar token renovado", error.message);
  return { token: r.token, openId: r.openId || openId };
}

async function guarded<T>(flow: "ads" | "account", fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isTikTokAuthError(e)) await markNeedsReconnect(flow, e instanceof Error ? e.message : "Token inválido");
    throw e;
  }
}

/* Lecturas cacheadas (~5 min). Los errores no se cachean. Desconectar o elegir cuenta invalida TIKTOK_TAG. */

export const cachedAdvertisers = unstable_cache(
  async (): Promise<Advertiser[]> => guarded("ads", async () => listAdvertisers(requireTikTokConfig(), await adsToken())),
  ["tiktok-advertisers"],
  { tags: [TIKTOK_TAG], revalidate: CACHE_SECONDS },
);

export type AdsReport = { total: AdsTotals; campaigns: CampaignRow[]; range: DateRange };

export const cachedAdsReport = unstable_cache(
  async (advertiserId: string, days: number): Promise<AdsReport> => {
    const range = dateRange(days);
    const r = await guarded("ads", async () => campaignReport(await adsToken(), advertiserId, range));
    return { ...r, range };
  },
  ["tiktok-report"],
  { tags: [TIKTOK_TAG], revalidate: CACHE_SECONDS },
);

export type AccountOverview = { profile: ProfileStats; videos: TikTokVideo[]; range: DateRange };

export const cachedAccountOverview = unstable_cache(
  async (days: number): Promise<AccountOverview> => {
    const range = dateRange(days);
    return guarded("account", async () => {
      const { token, openId } = await accountToken(requireTikTokConfig());
      const [profile, videos] = await Promise.all([businessProfile(token, openId, range), businessVideos(token, openId)]);
      return { profile, videos, range };
    });
  },
  ["tiktok-account"],
  { tags: [TIKTOK_TAG], revalidate: CACHE_SECONDS },
);

/** Desplazamiento horario de Santiago en una fecha ("-03:00"). */
function santiagoOffset(d: Date): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", timeZoneName: "longOffset" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "GMT-03:00";
  const m = /GMT([+-]\d{2}:\d{2})/.exec(part);
  return m ? m[1] : "-03:00";
}

/** Ventas reales pagadas en la tienda en el mismo rango (desde las 00:00 de Santiago del primer día). */
export async function storeRevenue(range: { since: string }): Promise<{ orders: number; revenue: number }> {
  const since = new Date(`${range.since}T00:00:00${santiagoOffset(new Date(`${range.since}T12:00:00Z`))}`).toISOString();
  const { data, error } = await createAdminClient().from("orders").select("total_clp").in("status", ["paid", "preparing", "shipped", "delivered"]).gte("paid_at", since);
  if (error) {
    console.error("[tiktok] ventas tienda", error.message);
    return { orders: 0, revenue: 0 };
  }
  return { orders: data?.length ?? 0, revenue: (data ?? []).reduce((n, o) => n + o.total_clp, 0) };
}

/** Mensaje legible para el panel. */
export function tiktokErrorMessage(e: unknown): string {
  if (e instanceof TikTokError) {
    if (e.code === "auth") return "La conexión con TikTok expiró o fue revocada. Vuelve a conectar.";
    if (e.code === "permission") return `TikTok no dio permiso para esta consulta (${e.message}). Revisa que la app tenga el permiso aprobado.`;
    if (e.code === "rate_limit") return "TikTok limitó las consultas por un momento. Intenta en unos minutos.";
    if (e.code === "not_configured") return e.message;
    if (e.code === "timeout") return "TikTok no respondió a tiempo. Intenta de nuevo.";
    return `TikTok respondió con un error: ${e.message}`;
  }
  return "No se pudo consultar a TikTok.";
}
