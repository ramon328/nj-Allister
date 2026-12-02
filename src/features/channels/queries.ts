import "server-only";
import { cache } from "react";
import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { createClient, createPublicClient } from "@/lib/supabase/server";
import { CMS_TAGS } from "@/features/cms/tags";
import type { OrderAttributionRow } from "@/lib/supabase/database.types";
import { DEFAULT_TRACKING, PIXEL_ENV, parseTracking, resolvePixels, type PixelConfig, type TrackingSettings } from "./schemas";

/* Lectura de "Canales y seguimiento". Misma caché/tag que los ajustes del CMS: guardar invalida al tiro. */

const cachedTracking = unstable_cache(
  async () => {
    const { data, error } = await createPublicClient().from("site_settings").select("tracking").eq("id", 1).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.tracking ?? null;
  },
  ["channels-tracking"],
  { tags: [CMS_TAGS.settings], revalidate: 600 },
);

/** Ajustes guardados (nunca falla: sin BD o sin la columna aún → vacíos, sin pixeles). */
export const getTrackingSettings = cache(async (): Promise<TrackingSettings> => {
  try {
    return parseTracking(await cachedTracking());
  } catch (e) {
    console.error("[channels] ajustes:", e instanceof Error ? e.message : e);
    return DEFAULT_TRACKING;
  }
});

/** IDs que se inyectan en el sitio (variable de entorno > panel). */
export const getPixelConfig = cache(async (): Promise<PixelConfig> => resolvePixels(await getTrackingSettings(), process.env));

/** ¿Están los tokens secretos de las APIs de servidor? (Solo se informa si existen, nunca su valor.) */
export function serverApiStatus() {
  return {
    metaCapi: Boolean(process.env.META_CAPI_TOKEN?.trim()),
    tiktokEvents: Boolean(process.env.TIKTOK_EVENTS_TOKEN?.trim()),
  };
}

/** Qué IDs vienen fijados por variable de entorno (el panel lo avisa: ahí lo guardado no manda). */
export function pixelEnvOverrides(): Record<keyof PixelConfig, boolean> {
  return { meta: Boolean(process.env[PIXEL_ENV.meta]?.trim()), ga4: Boolean(process.env[PIXEL_ENV.ga4]?.trim()), tiktok: Boolean(process.env[PIXEL_ENV.tiktok]?.trim()) };
}

/** /admin/canales: con la sesión del admin. */
export async function adminLoadTracking(): Promise<{ settings: TrackingSettings; loadError: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("site_settings").select("tracking").eq("id", 1).maybeSingle();
  if (error) {
    console.error("[channels] admin:", error.message);
    return { settings: DEFAULT_TRACKING, loadError: true };
  }
  return { settings: parseTracking(data?.tracking), loadError: false };
}

/** <meta> de verificación de dominio (Meta, Google, TikTok) para el <head> del sitio público. */
export async function getVerificationMetadata(): Promise<Metadata> {
  const t = await getTrackingSettings();
  const other: Record<string, string> = {};
  if (t.meta_domain_verification) other["facebook-domain-verification"] = t.meta_domain_verification;
  if (t.tiktok_site_verification) other[t.tiktok_verification_name] = t.tiktok_site_verification;
  if (!t.google_site_verification && !Object.keys(other).length) return {};
  return { verification: { ...(t.google_site_verification ? { google: t.google_site_verification } : {}), ...(Object.keys(other).length ? { other } : {}) } };
}

/** Origen del pedido para /admin/pedidos/[id] (RLS: solo admin). null si no hay datos. */
export async function getOrderAttribution(orderId: string): Promise<OrderAttributionRow | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("order_attribution")
      .select("order_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, referrer, landing_path, first_seen_at, fbp, fbc, ttclid, ttp, gclid, client_ip, user_agent, created_at")
      .eq("order_id", orderId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  } catch (e) {
    console.error("[channels] atribución", e instanceof Error ? e.message : e);
    return null;
  }
}
