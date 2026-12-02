import "server-only";
import { cachedAccountOverview, cachedAdsReport, getTikTokConnection, tiktokSetup } from "./server";

export type TikTokSummary = {
  connected: boolean;
  advertiserName?: string;
  spend7d?: number;
  conversions7d?: number;
  followers?: number;
  views7d?: number;
};

/**
 * Resumen para el hub de canales y el asistente (el llamador ya verificó admin).
 * Nunca lanza: lo que no se pueda leer queda sin definir.
 */
export async function getTikTokSummary(): Promise<TikTokSummary> {
  if (!tiktokSetup().cfg) return { connected: false };
  const { conn } = await getTikTokConnection();
  if (!conn || (!conn.hasAdsToken && !conn.hasAccountToken)) return { connected: false };
  const out: TikTokSummary = { connected: true, advertiserName: conn.advertiser_name ?? undefined };
  const [ads, account] = await Promise.allSettled([
    conn.hasAdsToken && conn.advertiser_id && !conn.ads_needs_reconnect ? cachedAdsReport(conn.advertiser_id, 7) : Promise.resolve(null),
    conn.hasAccountToken && !conn.account_needs_reconnect ? cachedAccountOverview(7) : Promise.resolve(null),
  ]);
  if (ads.status === "fulfilled" && ads.value) {
    out.spend7d = ads.value.total.spend;
    out.conversions7d = ads.value.total.conversions;
  }
  if (account.status === "fulfilled" && account.value) {
    out.followers = account.value.profile.followers ?? undefined;
    out.views7d = account.value.profile.videoViews;
  }
  return out;
}
