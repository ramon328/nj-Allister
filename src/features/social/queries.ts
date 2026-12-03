import "server-only";
import { unstable_cache } from "next/cache";
import { publicEnv } from "@/lib/env";
import { createPublicClient } from "@/lib/supabase/server";
import type { ProductOption, ProductVariant, SocialMetrics, SocialPostRow } from "@/lib/supabase/database.types";
import { getLivePromotions } from "@/features/promotions/queries";
import { isLive, promotionAppliesTo } from "@/features/promotions/compute";
import { badgeFor, headlineViews, permalinkLabel, rankFame, socialUrl, viewsSuffix, type Fame, type Reel, type ReelProduct } from "./shared";

/* Lecturas públicas del contenido social (solo publicaciones visibles; RLS + privilegios por columna). */

export const SOCIAL_TAG = "social";
const REVALIDATE = 600;

const POST_COLS = "id, source, media_type, permalink, caption, posted_at, video_path, poster_path, image_paths, metrics, featured, badge_text, position" as const;
type PublicPost = Pick<SocialPostRow, "id" | "source" | "media_type" | "permalink" | "caption" | "posted_at" | "video_path" | "poster_path" | "image_paths" | "metrics" | "featured" | "badge_text" | "position">;
type Link = { post_id: string; product_id: string; position: number; is_primary: boolean };
type Prod = { id: string; slug: string; name: string; sku: string; color_label: string | null; price_clp: number; compare_price_clp: number | null; image_url: string | null; stock: number; options: ProductOption[]; variants: ProductVariant[] };

type Snapshot = { posts: PublicPost[]; links: Link[]; products: Prod[] };

/** Todo lo visible en una sola lectura cacheada (~10 min, se invalida al guardar en el panel). */
const visibleSnapshot = unstable_cache(
  async (): Promise<Snapshot> => {
    const db = createPublicClient();
    const { data: posts, error } = await db.from("social_posts").select(POST_COLS).eq("visible", true).order("position").order("posted_at", { ascending: false }).limit(60);
    if (error) throw new Error(error.message);
    if (!posts?.length) return { posts: [], links: [], products: [] };
    const { data: links } = await db.from("social_post_products").select("post_id, product_id, position, is_primary").in("post_id", posts.map((p) => p.id));
    const ids = [...new Set((links ?? []).map((l) => l.product_id))];
    const { data: products } = ids.length
      ? await db.from("products").select("id, slug, name, sku, color_label, price_clp, compare_price_clp, image_url, stock, options, variants").in("id", ids).eq("active", true)
      : { data: [] as Prod[] };
    return { posts: posts as PublicPost[], links: links ?? [], products: (products ?? []) as Prod[] };
  },
  ["social-visible-v1"],
  { tags: [SOCIAL_TAG], revalidate: REVALIDATE },
);

async function snapshot(): Promise<Snapshot> {
  try {
    return await visibleSnapshot();
  } catch (e) {
    // Sin la tabla (migración pendiente) o red caída: la tienda sigue sin el bloque.
    console.error("[social] lectura", e instanceof Error ? e.message : e);
    return { posts: [], links: [], products: [] };
  }
}

type Built = { post: PublicPost; products: Prod[]; fame: Fame | undefined };

function build(s: Snapshot): Built[] {
  const byId = new Map(s.products.map((p) => [p.id, p]));
  const out: Built[] = [];
  const linksByPost = new Map<string, Link[]>();
  for (const l of s.links) linksByPost.set(l.post_id, [...(linksByPost.get(l.post_id) ?? []), l]);
  for (const post of s.posts) {
    const links = (linksByPost.get(post.id) ?? []).sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.position - b.position);
    const products = links.map((l) => byId.get(l.product_id)).filter((p): p is Prod => Boolean(p));
    const hasMedia = Boolean(post.video_path || post.poster_path || post.image_paths.length);
    if (products.length && hasMedia) out.push({ post, products, fame: undefined });
  }
  const fame = rankFame(out.map((b) => ({ id: b.post.id, metrics: b.post.metrics as SocialMetrics, productIds: b.products.map((p) => p.id) })));
  return out.map((b) => ({ ...b, fame: fame.get(b.post.id) }));
}

async function promoLabeler(): Promise<(productId: string) => string | null> {
  const rules = await getLivePromotions().catch(() => []);
  const now = Date.now();
  const live = rules.filter((r) => isLive(r, now));
  return (id) => live.find((r) => promotionAppliesTo(r, id))?.label ?? null;
}

function toReel(b: Built, promo: (id: string) => string | null, productId?: string): Reel {
  const base = publicEnv.supabaseUrl;
  const m = b.post.metrics as SocialMetrics;
  const images = b.post.image_paths.map((p) => socialUrl(base, p)).filter((u): u is string => Boolean(u));
  const products: ReelProduct[] = b.products.map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    sku: p.sku,
    color_label: p.color_label,
    price_clp: p.price_clp,
    compare_price_clp: p.compare_price_clp,
    image_url: p.image_url,
    stock: p.stock,
    needsChoice: (p.options ?? []).length > 0 || (p.variants ?? []).length > 0,
    promo: promo(p.id),
  }));
  // En la ficha, el producto de la ficha va primero.
  if (productId) products.sort((a, c) => Number(c.id === productId) - Number(a.id === productId));
  return {
    id: b.post.id,
    mediaType: b.post.media_type,
    video: b.post.media_type === "video" ? socialUrl(base, b.post.video_path) : null,
    poster: socialUrl(base, b.post.poster_path) ?? images[0] ?? null,
    images,
    permalink: b.post.permalink,
    permalinkLabel: permalinkLabel(b.post.permalink),
    caption: b.post.caption.slice(0, 300),
    badge: badgeFor(b.post, b.fame, productId),
    views: viewsSuffix(m),
    famous: Boolean(b.fame?.global),
    products,
  };
}

/** Reels vinculados a un producto (el más visto primero). Vacío si no hay. */
export async function reelsForProduct(productId: string, limit = 3): Promise<Reel[]> {
  const built = build(await snapshot()).filter((b) => b.products.some((p) => p.id === productId));
  if (!built.length) return [];
  const promo = await promoLabeler();
  return built
    .sort((a, b) => headlineViews(b.post.metrics as SocialMetrics) - headlineViews(a.post.metrics as SocialMetrics))
    .slice(0, limit)
    .map((b) => toReel(b, promo, productId));
}

export type ReelsSource = "featured" | "most_viewed" | "manual";

/** Reels para la sección de portada: destacados, más vistos u orden manual del panel. */
export async function reelsForSection(source: ReelsSource, limit: number): Promise<Reel[]> {
  let built = build(await snapshot()).filter((b) => b.products.some((p) => p.stock > 0));
  if (!built.length) return [];
  const byViews = (a: Built, b: Built) => headlineViews(b.post.metrics as SocialMetrics) - headlineViews(a.post.metrics as SocialMetrics);
  if (source === "featured") {
    const featured = built.filter((b) => b.post.featured);
    built = featured.length ? featured : built.sort(byViews);
  } else if (source === "most_viewed") built = built.sort(byViews);
  const promo = await promoLabeler();
  return built.slice(0, limit).map((b) => toReel(b, promo));
}

/** Ids de productos con al menos un reel visible (badge "En reel" del catálogo). */
export async function productIdsWithReels(): Promise<Set<string>> {
  return new Set(build(await snapshot()).flatMap((b) => b.products.map((p) => p.id)));
}
