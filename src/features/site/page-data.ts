import "server-only";
import { featuredProducts, getSettings, listCollections, listProducts, type ProductCard } from "@/features/catalog/queries";
import { getFaqs, getSiteSettings } from "@/features/cms/queries";
import { baseVars, type TokenVars } from "@/features/cms/tokens";
import type { ProductRowData, Section } from "@/features/cms/schemas";
import type { HomeContext } from "./home";
import { reelsForSection } from "@/features/social/queries";
import type { Reel } from "@/features/social/shared";

/* Datos que necesitan las secciones del CMS de cualquier página (portada, Nosotros, Envíos…):
   productos de cada fila, colecciones, preguntas y variables {así}. */

/** Fotos ya verificadas (también en vista previa, donde la caché de fetch no aplica). */
const imageChecks = new Map<string, { ok: boolean; at: number }>();
const CHECK_TTL = 60 * 60_000;

/** Algunas fotos del CDN anterior ya no existen: solo se muestran productos cuya foto responde. */
async function imageOk(url: string | null): Promise<boolean> {
  if (!url) return false;
  const hit = imageChecks.get(url);
  if (hit && Date.now() - hit.at < CHECK_TTL) return hit.ok;
  try {
    const res = await fetch(url, { method: "HEAD", next: { revalidate: 3600 }, signal: AbortSignal.timeout(2500) });
    imageChecks.set(url, { ok: res.ok, at: Date.now() });
    return res.ok;
  } catch {
    return true; // red lenta o caída: no ocultamos el producto por eso
  }
}

async function withImages(items: ProductCard[], limit: number): Promise<ProductCard[]> {
  const ok = await Promise.all(items.map((p) => imageOk(p.image_url)));
  return items.filter((_, i) => ok[i]).slice(0, limit);
}

const hasDiscount = (p: ProductCard) => p.compare_price_clp !== null && p.compare_price_clp > p.price_clp;

/**
 * Productos de cada fila, en el orden de la página: una fila no repite lo que ya mostró otra
 * más arriba (p. ej. "ofertas" excluye los destacados).
 */
async function loadRows(sections: Section[], byDiscount: ProductCard[]): Promise<Record<string, ProductCard[]>> {
  const rows: Record<string, ProductCard[]> = {};
  const shown = new Set<string>();
  const rowSections = sections.filter((s): s is Extract<Section, { type: "product_row" }> => s.type === "product_row");
  for (const s of rowSections) {
    const d: ProductRowData = s.data;
    let candidates: ProductCard[];
    if (d.source === "destacados") candidates = await featuredProducts(Math.max(12, d.limit + 4));
    else if (d.source === "ofertas") candidates = byDiscount.filter((p) => p.stock > 0 && hasDiscount(p));
    else candidates = (await listProducts({ collection: d.collection_slug })).items.filter((p) => p.stock > 0);
    const fresh = candidates.filter((p) => !shown.has(p.id)).slice(0, d.limit * 2);
    const items = await withImages(fresh, d.limit);
    items.forEach((p) => shown.add(p.id));
    rows[s.id] = items;
  }
  return rows;
}

/** Reels de cada sección social_reels (una sola lectura cacheada para todas). */
async function loadReels(sections: Section[]): Promise<Record<string, Reel[]>> {
  const list = sections.filter((s): s is Extract<Section, { type: "social_reels" }> => s.type === "social_reels");
  const pairs = await Promise.all(list.map(async (s) => [s.id, await reelsForSection(s.data.source, s.data.limit)] as const));
  return Object.fromEntries(pairs);
}

/** Contexto para pintar `sections`. `extraVars` agrega variables propias de la página. */
export async function loadPageContext(sections: Section[], extraVars: TokenVars = {}): Promise<HomeContext> {
  const faqSection = sections.find((s): s is Extract<Section, { type: "faq" }> => s.type === "faq");
  const needsProducts = sections.some((s) => s.type === "product_row" || s.type === "hero" || s.type === "text" || s.type === "benefits");
  const [collections, settings, site, faqs, byDiscount] = await Promise.all([
    listCollections(),
    getSettings(),
    getSiteSettings(),
    faqSection ? getFaqs(faqSection.data.placement) : Promise.resolve([]),
    // Una sola consulta: el total da el conteo del catálogo y el orden "oferta" las filas de ofertas.
    needsProducts ? listProducts({ sort: "oferta" }) : Promise.resolve({ items: [] as ProductCard[], total: 0 }),
  ]);
  const [rows, reels] = await Promise.all([loadRows(sections, byDiscount.items), loadReels(sections)]);
  return {
    vars: {
      ...baseVars(site, { shipping: settings.shipping_clp, freeShippingMin: settings.free_shipping_min_clp }),
      total_modelos: byDiscount.total > 0 ? String(byDiscount.total) : "",
      etiqueta_oferta: collections.find((c) => c.slug === "oferta")?.badge ?? "",
      ...extraVars,
    },
    site,
    collections,
    rows,
    faqs,
    reels,
  };
}
