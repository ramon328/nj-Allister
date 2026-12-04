import "server-only";
import { unstable_cache } from "next/cache";
import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, META_KEY, tokenKeyConfigured } from "@/lib/mail/crypto";
import { isAuthError, META_CALLBACK_PATH, MetaError, normalizeVersion, parseScopes, type MetaConfig } from "@/lib/meta/graph";
import { adInsights, dateRange, igAccountInsights, igMediaReach, igOverview, igShoppingSetup, listAssets, listPixels, type CampaignInsight, type IgAccountInsights, type InsightSummary, type IgOverview, type IgShopping, type MetaAssets, type MetaPixel } from "@/lib/meta/api";
import type { MetaConnectionRow } from "@/lib/supabase/database.types";

/* Conexión con Meta: configuración (env), fila única meta_connection y lecturas con caché de ~5 min. */

export const META_TAG = "meta-connection";
const CACHE_SECONDS = 300;

export type MetaSetup = { cfg: MetaConfig | null; missing: string[]; keyReady: boolean; scopes: string[] };

export function metaSetup(): MetaSetup {
  const appId = process.env.META_APP_ID?.trim() ?? "";
  const appSecret = process.env.META_APP_SECRET?.trim() ?? "";
  const missing = [!appId && "META_APP_ID", !appSecret && "META_APP_SECRET"].filter((x): x is string => Boolean(x));
  return {
    cfg: missing.length ? null : { appId, appSecret, version: normalizeVersion(process.env.META_GRAPH_VERSION) },
    missing,
    keyReady: tokenKeyConfigured(META_KEY),
    scopes: parseScopes(process.env.META_OAUTH_SCOPES),
  };
}

export function requireMetaConfig(): MetaConfig {
  const { cfg, missing } = metaSetup();
  if (!cfg) throw new MetaError("not_configured", `Falta ${missing.join(" y ")}`);
  return cfg;
}

/** Igual que Google: en producción NEXT_PUBLIC_SITE_URL; en desarrollo el origen real (localhost:3005). */
export function metaRedirectUri(requestOrigin?: string | null): string {
  const base = process.env.NODE_ENV !== "production" && requestOrigin ? requestOrigin.replace(/\/+$/, "") : publicEnv.siteUrl;
  return `${base}${META_CALLBACK_PATH}`;
}

export type MetaConnection = Omit<MetaConnectionRow, "access_token_enc"> & { hasToken: boolean };

/** Fila de conexión (service role; el llamador ya verificó admin). El token no sale de aquí. */
export async function getMetaConnection(): Promise<{ conn: MetaConnection | null; loadError: boolean }> {
  const { data, error } = await createAdminClient().from("meta_connection").select("*").eq("id", true).maybeSingle();
  if (error) {
    console.error("[meta] conexión", error.message);
    return { conn: null, loadError: true };
  }
  if (!data) return { conn: null, loadError: false };
  const { access_token_enc, ...rest } = data;
  return { conn: { ...rest, hasToken: Boolean(access_token_enc) }, loadError: false };
}

/** Token descifrado o null (sin conexión / llave cambiada). */
export async function getMetaToken(): Promise<string | null> {
  const { data } = await createAdminClient().from("meta_connection").select("access_token_enc").eq("id", true).maybeSingle();
  if (!data?.access_token_enc) return null;
  try {
    return decryptSecret(data.access_token_enc, META_KEY);
  } catch (e) {
    console.error("[meta] token ilegible", e instanceof Error ? e.message : e);
    return null;
  }
}

export async function markNeedsReconnect(message: string): Promise<void> {
  const { error } = await createAdminClient().from("meta_connection").update({ needs_reconnect: true, last_error: message.slice(0, 500) }).eq("id", true);
  if (error) console.error("[meta] marcar reconexión", error.message);
}

/** Ejecuta una lectura con el token guardado; si Meta dice que el token no sirve, marca "Reconectar". */
async function withToken<T>(fn: (cfg: MetaConfig, token: string) => Promise<T>): Promise<T> {
  const cfg = requireMetaConfig();
  const token = await getMetaToken();
  if (!token) throw new MetaError("auth", "No hay una conexión con Meta.");
  try {
    return await fn(cfg, token);
  } catch (e) {
    if (isAuthError(e)) await markNeedsReconnect(e instanceof Error ? e.message : "Token inválido");
    throw e;
  }
}

/* Lecturas cacheadas (~5 min). Los errores no se cachean. Desconectar o cambiar activos invalida META_TAG. */

export const cachedAssets = unstable_cache(async (): Promise<MetaAssets> => withToken((cfg, t) => listAssets(cfg, t)), ["meta-assets"], { tags: [META_TAG], revalidate: CACHE_SECONDS });

export const cachedPixels = unstable_cache(async (adAccountId: string): Promise<MetaPixel[]> => withToken((cfg, t) => listPixels(cfg, t, adAccountId)), ["meta-pixels"], {
  tags: [META_TAG],
  revalidate: CACHE_SECONDS,
});

export const cachedAdInsights = unstable_cache(
  async (adAccountId: string, days: number): Promise<{ total: InsightSummary; campaigns: CampaignInsight[]; range: { since: string; until: string } }> => {
    const range = dateRange(days);
    const r = await withToken((cfg, t) => adInsights(cfg, t, adAccountId, range));
    return { ...r, range };
  },
  ["meta-insights"],
  { tags: [META_TAG], revalidate: CACHE_SECONDS },
);

export const cachedIgOverview = unstable_cache(
  async (igUserId: string): Promise<IgOverview & { insights: IgAccountInsights }> =>
    withToken(async (cfg, t) => {
      const [ov, insights] = await Promise.all([igOverview(cfg, t, igUserId), igAccountInsights(cfg, t, igUserId)]);
      const reach = await igMediaReach(cfg, t, ov.media.map((m) => m.id));
      return { ...ov, media: ov.media.map((m) => ({ ...m, reach: reach[m.id] ?? null })), insights };
    }),
  ["meta-ig"],
  { tags: [META_TAG], revalidate: CACHE_SECONDS },
);

/** ¿El Instagram puede etiquetar productos y con qué catálogo? */
export const cachedIgShopping = unstable_cache(async (igUserId: string): Promise<IgShopping> => withToken((cfg, t) => igShoppingSetup(cfg, t, igUserId)), ["meta-ig-shopping"], {
  tags: [META_TAG],
  revalidate: CACHE_SECONDS,
});

/** Desplazamiento horario de Santiago en una fecha ("-03:00"). */
function santiagoOffset(d: Date): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", timeZoneName: "longOffset" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "GMT-03:00";
  const m = /GMT([+-]\d{2}:\d{2})/.exec(part);
  return m ? m[1] : "-03:00";
}

/** Ventas reales pagadas en la tienda en el mismo rango de días (desde las 00:00 de Santiago del primer día). */
export async function storeRevenue(range: { since: string }): Promise<{ orders: number; revenue: number }> {
  const since = new Date(`${range.since}T00:00:00${santiagoOffset(new Date(`${range.since}T12:00:00Z`))}`).toISOString();
  const { data, error } = await createAdminClient().from("orders").select("total_clp").in("status", ["paid", "preparing", "shipped", "delivered"]).gte("paid_at", since);
  if (error) {
    console.error("[meta] ventas tienda", error.message);
    return { orders: 0, revenue: 0 };
  }
  return { orders: data?.length ?? 0, revenue: (data ?? []).reduce((n, o) => n + o.total_clp, 0) };
}

/** Mensaje legible para el panel. */
export function metaErrorMessage(e: unknown): string {
  if (e instanceof MetaError) {
    if (e.code === "auth") return "La conexión con Meta expiró o fue revocada. Vuelve a conectar.";
    if (e.code === "permission") return `Meta no dio permiso para esta consulta (${e.message}).`;
    if (e.code === "rate_limit") return "Meta limitó las consultas por un momento. Intenta en unos minutos.";
    if (e.code === "not_configured") return e.message;
    if (e.code === "timeout") return "Meta no respondió a tiempo. Intenta de nuevo.";
    return `Meta respondió con un error: ${e.message}`;
  }
  return "No se pudo consultar a Meta.";
}

export type MetaSummary = {
  configured: boolean;
  connected: boolean;
  needsReconnect: boolean;
  userName?: string;
  currency?: string;
  spend7d?: number;
  roas7d?: number | null;
  purchases7d?: number;
  followers?: number;
  igUsername?: string;
};

/** Resumen para el hub de canales y el asistente (el llamador ya verificó admin). Nunca lanza. */
export async function getMetaSummary(): Promise<MetaSummary> {
  const configured = Boolean(metaSetup().cfg);
  const { conn } = await getMetaConnection().catch(() => ({ conn: null }));
  if (!conn?.hasToken || !conn.fb_user_id) return { configured, connected: false, needsReconnect: false };
  const out: MetaSummary = { configured, connected: true, needsReconnect: conn.needs_reconnect, userName: conn.fb_user_name ?? undefined, currency: conn.ad_account_currency ?? undefined, igUsername: conn.ig_username ?? undefined };
  if (!configured || conn.needs_reconnect) return out;
  const [ads, ig] = await Promise.allSettled([conn.ad_account_id ? cachedAdInsights(conn.ad_account_id, 7) : Promise.resolve(null), conn.ig_user_id ? cachedIgOverview(conn.ig_user_id) : Promise.resolve(null)]);
  if (ads.status === "fulfilled" && ads.value) {
    out.spend7d = ads.value.total.spend;
    out.roas7d = ads.value.total.roas;
    out.purchases7d = ads.value.total.purchases;
  }
  if (ig.status === "fulfilled" && ig.value) out.followers = ig.value.followers;
  return out;
}
