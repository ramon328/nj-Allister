import { graphRequest, MetaError, type MetaConfig } from "./graph";
import { IG_CAPTION_MAX, IG_CAROUSEL_MAX } from "./constants";

export { IG_CAPTION_MAX, IG_CAROUSEL_MAX };

/* Lecturas y publicación en la Graph API. Puro (config + token por parámetro) para probarlo con fetch simulado. */

type Paged<T> = { data?: T[] };

/* ---------------------------------------------------------------- activos */

export type MetaBusiness = { id: string; name: string };
export type MetaAdAccount = { id: string; name: string; currency: string; status: number };
export type MetaPage = { id: string; name: string; ig: { id: string; username: string; picture: string | null } | null };
export type MetaPixel = { id: string; name: string };
export type MetaAssets = { businesses: MetaBusiness[]; adAccounts: MetaAdAccount[]; pages: MetaPage[] };

/** Estados de cuenta publicitaria (account_status). */
export const AD_ACCOUNT_STATUS: Record<number, string> = { 1: "Activa", 2: "Deshabilitada", 3: "Pago pendiente", 7: "En revisión", 8: "Pendiente de cierre", 9: "En período de gracia", 100: "Pendiente de cierre", 101: "Cerrada" };

/** "act_123" o "123" → "123". */
export const stripAct = (id: string) => id.replace(/^act_/, "");

export async function listAssets(cfg: MetaConfig, token: string): Promise<MetaAssets> {
  // Si falta business_management, /me/businesses falla: no debe tumbar el resto.
  const businesses = graphRequest<Paged<{ id: string; name?: string }>>(cfg, token, "me/businesses", { params: { fields: "id,name", limit: 50 } }).catch((e: unknown) => {
    if (e instanceof MetaError && e.code === "permission") return { data: [] };
    throw e;
  });
  const [b, a, p] = await Promise.all([
    businesses,
    graphRequest<Paged<{ account_id?: string; id?: string; name?: string; currency?: string; account_status?: number }>>(cfg, token, "me/adaccounts", { params: { fields: "name,account_id,currency,account_status", limit: 100 } }),
    graphRequest<Paged<{ id: string; name?: string; instagram_business_account?: { id: string; username?: string; profile_picture_url?: string } }>>(cfg, token, "me/accounts", {
      params: { fields: "id,name,instagram_business_account{id,username,profile_picture_url}", limit: 100 },
    }),
  ]);
  return {
    businesses: (b.data ?? []).map((x) => ({ id: x.id, name: x.name ?? x.id })),
    adAccounts: (a.data ?? [])
      .map((x) => ({ id: stripAct(x.account_id ?? x.id ?? ""), name: x.name ?? "", currency: x.currency ?? "", status: x.account_status ?? 0 }))
      .filter((x) => /^\d+$/.test(x.id)),
    pages: (p.data ?? []).map((x) => ({
      id: x.id,
      name: x.name ?? x.id,
      ig: x.instagram_business_account ? { id: x.instagram_business_account.id, username: x.instagram_business_account.username ?? "", picture: x.instagram_business_account.profile_picture_url ?? null } : null,
    })),
  };
}

export async function listPixels(cfg: MetaConfig, token: string, adAccountId: string): Promise<MetaPixel[]> {
  const r = await graphRequest<Paged<{ id: string; name?: string }>>(cfg, token, `act_${stripAct(adAccountId)}/adspixels`, { params: { fields: "id,name", limit: 50 } });
  return (r.data ?? []).map((x) => ({ id: x.id, name: x.name ?? x.id }));
}

/* ---------------------------------------------------------------- anuncios */

type ActionRow = { action_type?: string; value?: string };
export type RawInsight = {
  spend?: string;
  impressions?: string;
  clicks?: string;
  ctr?: string;
  actions?: ActionRow[];
  action_values?: ActionRow[];
  campaign_id?: string;
  campaign_name?: string;
};

export type InsightSummary = { spend: number; impressions: number; clicks: number; ctr: number; purchases: number; purchaseValue: number; roas: number | null };
export type CampaignInsight = InsightSummary & { id: string; name: string };

/**
 * Tipos de acción de compra, en orden de preferencia. NO se suman: Meta reporta la misma compra en varios
 * (omni_purchase incluye web + app + tienda; purchase y offsite_conversion.fb_pixel_purchase se solapan).
 */
const PURCHASE_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"] as const;

export function pickPurchase(rows: ActionRow[] | undefined): number {
  for (const t of PURCHASE_TYPES) {
    const hit = rows?.find((r) => r.action_type === t);
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
}

const num = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? Number(v) : 0);

export function mapInsight(row: RawInsight | undefined): InsightSummary {
  const spend = num(row?.spend);
  const impressions = num(row?.impressions);
  const clicks = num(row?.clicks);
  const purchaseValue = pickPurchase(row?.action_values);
  return {
    spend,
    impressions,
    clicks,
    ctr: row?.ctr !== undefined ? num(row.ctr) : impressions ? (clicks / impressions) * 100 : 0,
    purchases: pickPurchase(row?.actions),
    purchaseValue,
    roas: spend > 0 ? purchaseValue / spend : null,
  };
}

/** Rango de N días terminando hoy (zona horaria dada), en el formato time_range de Meta. */
export function dateRange(days: number, now: Date = new Date(), timeZone = "America/Santiago"): { since: string; until: string } {
  const fmt = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return { since: fmt(new Date(now.getTime() - (days - 1) * 86_400_000)), until: fmt(now) };
}

const INSIGHT_FIELDS = "spend,impressions,clicks,ctr,actions,action_values";

export async function adInsights(cfg: MetaConfig, token: string, adAccountId: string, range: { since: string; until: string }): Promise<{ total: InsightSummary; campaigns: CampaignInsight[] }> {
  const act = `act_${stripAct(adAccountId)}/insights`;
  const time_range = JSON.stringify(range);
  const [total, byCampaign] = await Promise.all([
    graphRequest<Paged<RawInsight>>(cfg, token, act, { params: { fields: INSIGHT_FIELDS, time_range } }),
    graphRequest<Paged<RawInsight>>(cfg, token, act, { params: { fields: `campaign_id,campaign_name,${INSIGHT_FIELDS}`, level: "campaign", time_range, limit: 100 } }),
  ]);
  return { total: mapInsight(total.data?.[0]), campaigns: topCampaigns(byCampaign.data ?? []) };
}

export function topCampaigns(rows: RawInsight[], n = 5): CampaignInsight[] {
  return rows
    .map((r) => ({ id: r.campaign_id ?? "", name: r.campaign_name ?? "(sin nombre)", ...mapInsight(r) }))
    .sort((a, b) => b.spend - a.spend)
    .slice(0, n);
}

/* ---------------------------------------------------------------- Instagram */

export type IgMedia = { id: string; caption: string; type: string; thumb: string | null; permalink: string | null; timestamp: string | null; likes: number; comments: number; reach?: number | null };
export type IgOverview = { username: string; followers: number; mediaCount: number; picture: string | null; media: IgMedia[] };

export async function igOverview(cfg: MetaConfig, token: string, igUserId: string): Promise<IgOverview> {
  const [profile, media] = await Promise.all([
    graphRequest<{ username?: string; followers_count?: number; media_count?: number; profile_picture_url?: string }>(cfg, token, igUserId, { params: { fields: "username,followers_count,media_count,profile_picture_url" } }),
    graphRequest<Paged<{ id: string; caption?: string; media_type?: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp?: string; like_count?: number; comments_count?: number }>>(cfg, token, `${igUserId}/media`, {
      params: { fields: "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count", limit: 6 },
    }),
  ]);
  return {
    username: profile.username ?? "",
    followers: profile.followers_count ?? 0,
    mediaCount: profile.media_count ?? 0,
    picture: profile.profile_picture_url ?? null,
    media: (media.data ?? []).slice(0, 6).map((m) => ({
      id: m.id,
      caption: m.caption ?? "",
      type: m.media_type ?? "",
      thumb: (m.media_type === "VIDEO" ? m.thumbnail_url : m.media_url) ?? m.thumbnail_url ?? null,
      permalink: m.permalink ?? null,
      timestamp: m.timestamp ?? null,
      likes: m.like_count ?? 0,
      comments: m.comments_count ?? 0,
    })),
  };
}

export type IgAccountInsights = { reach: number | null; views: number | null; profileViews: number | null; days: number };

/**
 * Métricas de la cuenta (alcance, visualizaciones, visitas al perfil) en los últimos N días (máx. 30).
 * Requiere instagram_manage_insights. "impressions" está obsoleta desde v22: se usa "views".
 * Cada métrica se pide por separado: si una no está disponible no tumba las demás.
 */
export async function igAccountInsights(cfg: MetaConfig, token: string, igUserId: string, days = 28, now: Date = new Date()): Promise<IgAccountInsights> {
  const d = Math.min(30, Math.max(1, days));
  const until = Math.floor(now.getTime() / 1000);
  const since = until - d * 86_400;
  const one = async (metric: string): Promise<number | null> => {
    try {
      const r = await graphRequest<Paged<{ name?: string; total_value?: { value?: number } }>>(cfg, token, `${igUserId}/insights`, {
        params: { metric, period: "day", metric_type: "total_value", since, until },
      });
      const v = r.data?.[0]?.total_value?.value;
      return typeof v === "number" ? v : null;
    } catch (e) {
      if (e instanceof MetaError && e.code === "auth") throw e;
      return null;
    }
  };
  const [reach, views, profileViews] = await Promise.all([one("reach"), one("views"), one("profile_views")]);
  return { reach, views, profileViews, days: d };
}

/** Alcance de cada publicación (null si Meta no lo entrega, p. ej. posts antiguos o sin permiso). */
export async function igMediaReach(cfg: MetaConfig, token: string, mediaIds: string[]): Promise<Record<string, number | null>> {
  const pairs = await Promise.all(
    mediaIds.map(async (id): Promise<[string, number | null]> => {
      try {
        const r = await graphRequest<Paged<{ name?: string; values?: Array<{ value?: number }> }>>(cfg, token, `${id}/insights`, { params: { metric: "reach" } });
        const v = r.data?.[0]?.values?.[0]?.value;
        return [id, typeof v === "number" ? v : null];
      } catch (e) {
        if (e instanceof MetaError && e.code === "auth") throw e;
        return [id, null];
      }
    }),
  );
  return Object.fromEntries(pairs);
}


type Sleep = (ms: number) => Promise<void>;
const defaultSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Espera a que el contenedor esté FINISHED (las fotos suelen estarlo al tiro). */
async function waitReady(cfg: MetaConfig, token: string, containerId: string, sleep: Sleep): Promise<void> {
  for (let i = 0; i < 10; i++) {
    const s = await graphRequest<{ status_code?: string; status?: string }>(cfg, token, containerId, { params: { fields: "status_code,status" } });
    if (!s.status_code || s.status_code === "FINISHED" || s.status_code === "PUBLISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new MetaError("bad_response", `Instagram rechazó la imagen: ${s.status ?? s.status_code}`);
    await sleep(1500);
  }
  throw new MetaError("timeout", "Instagram tardó demasiado en procesar las imágenes.");
}

/* ---------------------------------------------------------------- etiquetas de producto (Instagram Shopping) */

export type IgCatalog = { id: string; name: string; shopName: string | null };
export type IgShopping = { eligible: boolean; catalogs: IgCatalog[] };

/** ¿La cuenta puede etiquetar productos (tienda de Instagram aprobada) y con qué catálogos? */
export async function igShoppingSetup(cfg: MetaConfig, token: string, igUserId: string): Promise<IgShopping> {
  const elig = await graphRequest<{ shopping_product_tag_eligibility?: boolean }>(cfg, token, igUserId, { params: { fields: "shopping_product_tag_eligibility" } });
  if (!elig.shopping_product_tag_eligibility) return { eligible: false, catalogs: [] };
  const r = await graphRequest<Paged<{ catalog_id?: string; catalog_name?: string; shop_name?: string }>>(cfg, token, `${igUserId}/available_catalogs`, { params: { fields: "catalog_id,catalog_name,shop_name" } });
  return {
    eligible: true,
    catalogs: (r.data ?? []).filter((c) => c.catalog_id && /^\d+$/.test(c.catalog_id)).map((c) => ({ id: c.catalog_id as string, name: c.catalog_name ?? (c.catalog_id as string), shopName: c.shop_name ?? null })),
  };
}

/** approved | pending | rejected | outdated | no_review… (Meta solo muestra la etiqueta si está "approved"). */
export type IgTaggableProduct = { productId: string; retailerId: string; name: string; reviewStatus: string };

/**
 * Busca un producto del catálogo por su retailer_id (el `id` del feed: SKU o UUID). `q` busca por nombre o SKU,
 * así que se filtra por coincidencia exacta del retailer_id.
 */
export async function findTaggableProduct(cfg: MetaConfig, token: string, igUserId: string, catalogId: string, retailerId: string): Promise<IgTaggableProduct | null> {
  const r = await graphRequest<Paged<{ product_id?: number | string; retailer_id?: string; product_name?: string; review_status?: string }>>(cfg, token, `${igUserId}/catalog_product_search`, {
    params: { catalog_id: catalogId, q: retailerId },
  });
  const hit = (r.data ?? []).find((p) => p.retailer_id === retailerId && p.product_id !== undefined);
  if (!hit) return null;
  return { productId: String(hit.product_id), retailerId, name: hit.product_name ?? "", reviewStatus: hit.review_status ?? "" };
}

/** Etiqueta en el centro-abajo de la foto (Instagram exige x/y entre 0 y 1 en imágenes). */
export function productTagsParam(productIds: string[]): string | undefined {
  const ids = [...new Set(productIds)].slice(0, 5);
  return ids.length ? JSON.stringify(ids.map((product_id) => ({ product_id, x: 0.5, y: 0.8 }))) : undefined;
}

/**
 * Publica en Instagram: 1 imagen → contenedor simple; 2–10 → hijos is_carousel_item + contenedor CAROUSEL.
 * Luego /media_publish. Las URLs deben ser públicas y JPEG. `productIds`: productos del catálogo a etiquetar
 * (en la foto, o en la primera del carrusel).
 */
export async function publishToInstagram(
  cfg: MetaConfig,
  token: string,
  igUserId: string,
  input: { imageUrls: string[]; caption: string; productIds?: string[] },
  sleep: Sleep = defaultSleep,
): Promise<{ mediaId: string; permalink: string | null }> {
  const urls = input.imageUrls;
  const tags = productTagsParam(input.productIds ?? []);
  if (!urls.length || urls.length > IG_CAROUSEL_MAX) throw new MetaError("bad_response", `Elige entre 1 y ${IG_CAROUSEL_MAX} imágenes.`);
  if (urls.some((u) => !/^https:\/\//.test(u))) throw new MetaError("bad_response", "Las imágenes deben tener una URL pública https.");
  const caption = input.caption.slice(0, IG_CAPTION_MAX);
  const create = (params: Record<string, string | boolean | undefined>) => graphRequest<{ id?: string }>(cfg, token, `${igUserId}/media`, { method: "POST", params });
  const idOf = (r: { id?: string }) => {
    if (!r.id) throw new MetaError("bad_response", "Instagram no entregó el contenedor.");
    return r.id;
  };

  let containerId: string;
  if (urls.length === 1) {
    containerId = idOf(await create({ image_url: urls[0], caption, product_tags: tags }));
  } else {
    const children: string[] = [];
    // Un producto no se puede repetir en el mismo post: se etiqueta solo en la primera foto.
    for (const [i, u] of urls.entries()) children.push(idOf(await create({ image_url: u, is_carousel_item: true, product_tags: i === 0 ? tags : undefined })));
    for (const c of children) await waitReady(cfg, token, c, sleep);
    containerId = idOf(await create({ media_type: "CAROUSEL", children: children.join(","), caption }));
  }
  await waitReady(cfg, token, containerId, sleep);
  const published = await graphRequest<{ id?: string }>(cfg, token, `${igUserId}/media_publish`, { method: "POST", params: { creation_id: containerId } });
  const mediaId = idOf(published);
  const info = await graphRequest<{ permalink?: string }>(cfg, token, mediaId, { params: { fields: "permalink" } }).catch(() => ({ permalink: undefined }));
  return { mediaId, permalink: info.permalink ?? null };
}

/** Texto sugerido para el post: nombre, precio y enlace. */
export function defaultCaption(p: { name: string; priceLabel: string; url: string }): string {
  return `${p.name}\n${p.priceLabel}\n\nCómpralos en ${p.url}\n\n#AllisterEyewear #lentes #lentesdesol`;
}
