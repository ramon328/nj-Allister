import { graphRequest, MetaError, type MetaConfig } from "./graph";
import { mapInsight, pickPurchase, stripAct, type RawInsight } from "./api";

/* Lecturas para "Contenido social": publicaciones de Instagram con métricas y anuncios con su creativo.
   Puro (config + token por parámetro) para probarlo con fetch simulado. */

type Paged<T> = { data?: T[]; paging?: { next?: string } };

export type SocialMetricsRaw = Partial<Record<"views" | "plays" | "reach" | "likes" | "comments" | "shares" | "saves" | "ad_spend" | "ad_purchases" | "roas", number>>;

export type FetchedPost = {
  externalId: string;
  source: "instagram" | "meta_ad";
  mediaType: "image" | "video" | "carousel";
  caption: string;
  permalink: string | null;
  postedAt: string | null;
  /** URL temporal del video (vence): se copia al bucket. */
  videoUrl: string | null;
  /** URL temporal de la portada o de la foto. */
  thumbUrl: string | null;
  imageUrls: string[];
  metrics: SocialMetricsRaw;
};

type IgRaw = {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
  children?: { data?: Array<{ media_type?: string; media_url?: string; thumbnail_url?: string }> };
};

const IG_FIELDS = "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children{media_type,media_url,thumbnail_url}";

export function mapIgMedia(m: IgRaw): FetchedPost {
  const type = (m.media_type ?? "").toUpperCase();
  const mediaType = type === "VIDEO" ? "video" : type === "CAROUSEL_ALBUM" ? "carousel" : "image";
  const kids = m.children?.data ?? [];
  const imageUrls = mediaType === "carousel" ? kids.filter((k) => (k.media_type ?? "").toUpperCase() === "IMAGE" && k.media_url).map((k) => k.media_url as string).slice(0, 10) : mediaType === "image" && m.media_url ? [m.media_url] : [];
  // Un carrusel que empieza con video se trata como video (es lo que se ve primero).
  const firstVideo = mediaType === "carousel" ? kids.find((k) => (k.media_type ?? "").toUpperCase() === "VIDEO") : undefined;
  return {
    externalId: `ig_${m.id}`,
    source: "instagram",
    mediaType: firstVideo && !imageUrls.length ? "video" : mediaType,
    caption: m.caption ?? "",
    permalink: m.permalink ?? null,
    postedAt: m.timestamp ?? null,
    videoUrl: mediaType === "video" ? (m.media_url ?? null) : (firstVideo?.media_url ?? null),
    thumbUrl: mediaType === "video" ? (m.thumbnail_url ?? null) : (m.thumbnail_url ?? m.media_url ?? kids[0]?.thumbnail_url ?? kids[0]?.media_url ?? null),
    imageUrls,
    metrics: { likes: m.like_count ?? undefined, comments: m.comments_count ?? undefined },
  };
}

/** Últimas publicaciones de la cuenta de Instagram (máx. `limit`, 50 por página). */
export async function igRecentMedia(cfg: MetaConfig, token: string, igUserId: string, limit = 25): Promise<FetchedPost[]> {
  const r = await graphRequest<Paged<IgRaw>>(cfg, token, `${igUserId}/media`, { params: { fields: IG_FIELDS, limit: Math.min(50, limit) } });
  return (r.data ?? []).slice(0, limit).map(mapIgMedia);
}

type InsightRow = { name?: string; values?: Array<{ value?: number }>; total_value?: { value?: number } };
const INSIGHT_KEY: Record<string, keyof SocialMetricsRaw> = { views: "views", plays: "plays", reach: "reach", saved: "saves", shares: "shares", likes: "likes", comments: "comments" };

/**
 * Métricas de una publicación. Los nombres cambiaron entre versiones (v22 reemplazó plays/impressions por
 * views): se prueban combinaciones de más nueva a más antigua y gana la primera que Meta acepta.
 * Un error de permiso o de métrica inválida no corta la sincronización: devuelve lo que haya.
 */
export async function igMediaInsights(cfg: MetaConfig, token: string, mediaId: string, isVideo: boolean): Promise<SocialMetricsRaw> {
  const sets = isVideo ? ["views,reach,saved,shares", "plays,reach,saved,shares", "reach,saved"] : ["views,reach,saved,shares", "reach,saved", "reach"];
  for (const metric of sets) {
    try {
      const r = await graphRequest<Paged<InsightRow>>(cfg, token, `${mediaId}/insights`, { params: { metric } });
      const out: SocialMetricsRaw = {};
      for (const row of r.data ?? []) {
        const key = row.name ? INSIGHT_KEY[row.name] : undefined;
        const v = row.values?.[0]?.value ?? row.total_value?.value;
        if (key && typeof v === "number") out[key] = v;
      }
      return out;
    } catch (e) {
      if (e instanceof MetaError && (e.code === "auth" || e.code === "rate_limit")) throw e;
    }
  }
  return {};
}

/* ------------------------------ anuncios ------------------------------ */

type AdRaw = {
  id: string;
  name?: string;
  effective_status?: string;
  created_time?: string;
  creative?: {
    id?: string;
    body?: string;
    title?: string;
    video_id?: string;
    image_url?: string;
    thumbnail_url?: string;
    instagram_permalink_url?: string;
    effective_instagram_media_id?: string;
    object_story_spec?: {
      video_data?: { video_id?: string; message?: string; title?: string; image_url?: string };
      link_data?: { message?: string; name?: string; picture?: string; link?: string };
    };
  };
  insights?: { data?: Array<RawInsight & { purchase_roas?: Array<{ action_type?: string; value?: string }> }> };
};

export type FetchedAd = FetchedPost & { videoId: string | null };

export function mapAd(a: AdRaw): FetchedAd {
  const c = a.creative ?? {};
  const spec = c.object_story_spec ?? {};
  const videoId = c.video_id ?? spec.video_data?.video_id ?? null;
  const text = [c.title, c.body, spec.video_data?.title, spec.video_data?.message, spec.link_data?.name, spec.link_data?.message, a.name].filter(Boolean).join("\n");
  const ins = a.insights?.data?.[0];
  const sum = mapInsight(ins);
  const roasRow = ins?.purchase_roas?.length ? pickPurchase(ins.purchase_roas) || null : null;
  const metrics: SocialMetricsRaw = { ad_spend: sum.spend, ad_purchases: sum.purchases };
  const roas = roasRow ?? sum.roas;
  if (roas !== null && roas !== undefined) metrics.roas = roas;
  return {
    externalId: `ad_${a.id}`,
    source: "meta_ad",
    mediaType: videoId ? "video" : "image",
    caption: text.slice(0, 2200),
    permalink: c.instagram_permalink_url ?? null,
    postedAt: a.created_time ?? null,
    videoUrl: null,
    thumbUrl: c.thumbnail_url ?? spec.video_data?.image_url ?? c.image_url ?? spec.link_data?.picture ?? null,
    imageUrls: !videoId && (c.image_url ?? spec.link_data?.picture) ? [(c.image_url ?? spec.link_data?.picture) as string] : [],
    metrics,
    videoId,
  };
}

const AD_FIELDS =
  "id,name,effective_status,created_time,creative{id,body,title,video_id,image_url,thumbnail_url,instagram_permalink_url,effective_instagram_media_id,object_story_spec},insights.date_preset(last_30d){spend,impressions,clicks,actions,action_values,purchase_roas}";

/** Anuncios de la cuenta (activos y pausados recientes) con su creativo e insights de 30 días. */
export async function recentAds(cfg: MetaConfig, token: string, adAccountId: string, limit = 25): Promise<FetchedAd[]> {
  const r = await graphRequest<Paged<AdRaw>>(cfg, token, `act_${stripAct(adAccountId)}/ads`, {
    params: { fields: AD_FIELDS, limit: Math.min(50, limit), effective_status: JSON.stringify(["ACTIVE", "PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED"]) },
  });
  return (r.data ?? []).slice(0, limit).map(mapAd);
}

/** URL descargable de un video de anuncio (solo si la cuenta es dueña del video). null si Meta no la da. */
export async function adVideoSource(cfg: MetaConfig, token: string, videoId: string): Promise<{ source: string | null; picture: string | null }> {
  try {
    const r = await graphRequest<{ source?: string; picture?: string }>(cfg, token, videoId, { params: { fields: "source,picture" } });
    return { source: r.source ?? null, picture: r.picture ?? null };
  } catch (e) {
    if (e instanceof MetaError && (e.code === "auth" || e.code === "rate_limit")) throw e;
    return { source: null, picture: null };
  }
}
