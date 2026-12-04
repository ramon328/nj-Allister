import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, GOOGLE_KEY, tokenKeyConfigured } from "@/lib/mail/crypto";
import { GoogleError, googleOAuthConfigured, refreshAccessToken } from "@/lib/mail/google";
import { isMerchantAuthError, listDataSources, listMerchantAccounts, latestFileUpload, MerchantError, productStatusCounts, type MerchantAccount, type MerchantDataSource, type MerchantFileUpload, type ProductStatusCounts } from "@/lib/google/merchant";
import type { GoogleConnectionRow } from "@/lib/supabase/database.types";

/* Conexión con Google Merchant Center: fila única google_connection y lecturas con caché de ~5 min. */

export const GOOGLE_TAG = "google-connection";
const CACHE_SECONDS = 300;

export const googleKeyReady = () => tokenKeyConfigured(GOOGLE_KEY);
export const googleConfigured = () => googleOAuthConfigured();

export type GoogleConnection = Omit<GoogleConnectionRow, "refresh_token_enc"> & { hasToken: boolean };

/** Fila de conexión (service role; el llamador ya verificó admin). El token no sale de aquí. */
export async function getGoogleConnection(): Promise<{ conn: GoogleConnection | null; loadError: boolean }> {
  const { data, error } = await createAdminClient().from("google_connection").select("*").eq("id", true).maybeSingle();
  if (error) {
    console.error("[google] conexión", error.message);
    return { conn: null, loadError: true };
  }
  if (!data) return { conn: null, loadError: false };
  const { refresh_token_enc, ...rest } = data;
  return { conn: { ...rest, hasToken: Boolean(refresh_token_enc) }, loadError: false };
}

/** Refresh token descifrado o null (sin conexión / llave cambiada). */
export async function getGoogleRefreshToken(): Promise<string | null> {
  const { data } = await createAdminClient().from("google_connection").select("refresh_token_enc").eq("id", true).maybeSingle();
  if (!data?.refresh_token_enc) return null;
  try {
    return decryptSecret(data.refresh_token_enc, GOOGLE_KEY);
  } catch (e) {
    console.error("[google] token ilegible", e instanceof Error ? e.message : e);
    return null;
  }
}

export async function markGoogleNeedsReconnect(message: string): Promise<void> {
  const { error } = await createAdminClient().from("google_connection").update({ needs_reconnect: true, last_error: message.slice(0, 500) }).eq("id", true);
  if (error) console.error("[google] marcar reconexión", error.message);
}

/** Access token de ~1 h guardado en memoria del proceso (Fluid Compute reutiliza instancias). */
let accessCache: { refresh: string; token: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string> {
  const refresh = await getGoogleRefreshToken();
  if (!refresh) throw new MerchantError("auth", "No hay una conexión con Google.");
  if (accessCache && accessCache.refresh === refresh && accessCache.expiresAt - 60_000 > Date.now()) return accessCache.token;
  try {
    const r = await refreshAccessToken(refresh);
    accessCache = { refresh, token: r.accessToken, expiresAt: r.expiresAt };
    return r.accessToken;
  } catch (e) {
    // invalid_grant: el usuario quitó el acceso o cambió la contraseña.
    if (e instanceof GoogleError && e.code === "invalid_grant") throw new MerchantError("auth", "Google revocó el acceso.");
    throw e;
  }
}

/** Ejecuta una llamada con el token; si Google dice que el token no sirve, marca "Reconectar". */
export async function withGoogleToken<T>(fn: (token: string) => Promise<T>): Promise<T> {
  try {
    return await fn(await accessToken());
  } catch (e) {
    if (isMerchantAuthError(e)) {
      accessCache = null;
      await markGoogleNeedsReconnect(e instanceof Error ? e.message : "Token inválido");
    }
    throw e;
  }
}

/* Lecturas cacheadas (~5 min). Los errores no se cachean. Desconectar o cambiar la cuenta invalida GOOGLE_TAG. */

export const cachedMerchantAccounts = unstable_cache(async (): Promise<MerchantAccount[]> => withGoogleToken((t) => listMerchantAccounts(t)), ["google-merchant-accounts"], {
  tags: [GOOGLE_TAG],
  revalidate: CACHE_SECONDS,
});

export const cachedDataSources = unstable_cache(async (merchantId: string): Promise<MerchantDataSource[]> => withGoogleToken((t) => listDataSources(t, merchantId)), ["google-datasources"], {
  tags: [GOOGLE_TAG],
  revalidate: CACHE_SECONDS,
});

export const cachedMerchantStatus = unstable_cache(
  async (merchantId: string, dataSourceId: string | null): Promise<{ counts: ProductStatusCounts; upload: MerchantFileUpload | null }> =>
    withGoogleToken(async (t) => {
      const [counts, upload] = await Promise.all([productStatusCounts(t, merchantId), dataSourceId ? latestFileUpload(t, merchantId, dataSourceId).catch(() => null) : Promise.resolve(null)]);
      return { counts, upload };
    }),
  ["google-merchant-status"],
  { tags: [GOOGLE_TAG], revalidate: CACHE_SECONDS },
);

/** Mensaje legible para el panel. */
export function googleErrorMessage(e: unknown): string {
  if (e instanceof MerchantError) {
    if (e.code === "auth") return "La conexión con Google expiró o fue revocada. Vuelve a conectar.";
    if (e.code === "not_registered") return "El proyecto de Google Cloud aún no está registrado en Merchant Center. Pulsa “Registrar proyecto” más abajo.";
    if (e.code === "api_disabled") return "La Merchant API no está habilitada en el proyecto de Google Cloud (APIs y servicios → Biblioteca → Merchant API → Habilitar).";
    if (e.code === "permission") return `Google no dio permiso para esta consulta (${e.message}).`;
    if (e.code === "rate_limit") return "Google limitó las consultas por un momento. Intenta en unos minutos.";
    if (e.code === "timeout") return "Google no respondió a tiempo. Intenta de nuevo.";
    return `Google respondió con un error: ${e.message}`;
  }
  if (e instanceof GoogleError) return e.code === "not_configured" ? e.message : `Google respondió con un error: ${e.message}`;
  return "No se pudo consultar a Google.";
}

export type GoogleSummary = { configured: boolean; connected: boolean; needsReconnect: boolean; email?: string; merchantName?: string; counts?: ProductStatusCounts };

/** Resumen para el hub de canales (el llamador ya verificó admin). Nunca lanza. */
export async function getGoogleSummary(): Promise<GoogleSummary> {
  const configured = googleConfigured();
  const { conn } = await getGoogleConnection().catch(() => ({ conn: null }));
  if (!conn?.hasToken || !conn.email) return { configured, connected: false, needsReconnect: false };
  const out: GoogleSummary = { configured, connected: true, needsReconnect: conn.needs_reconnect, email: conn.email, merchantName: conn.merchant_name ?? undefined };
  if (!configured || conn.needs_reconnect || !conn.merchant_id) return out;
  try {
    out.counts = (await cachedMerchantStatus(conn.merchant_id, conn.datasource_id)).counts;
  } catch {
    /* el hub muestra "—" */
  }
  return out;
}
