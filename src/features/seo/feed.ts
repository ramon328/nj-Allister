import "server-only";
import { createPublicClient } from "@/lib/supabase/server";
import { getSettings } from "@/features/catalog/queries";
import type { ProductRow } from "@/lib/supabase/database.types";
import { BRAND, GOOGLE_CATEGORY, KIND_LABEL, SHIPPING_POLICY, plainText, productTitle, shippingFor } from "./constants";
import { absUrl } from "./schema";

/** Un ítem de catálogo listo para Google Merchant Center y Meta Commerce Manager. */
export type FeedItem = {
  id: string;
  title: string;
  description: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  /** Precio "antes" (o el único precio si no hay oferta), formato "39900 CLP". */
  price: string;
  salePrice: string | null;
  availability: "in stock" | "out of stock";
  inventory: number;
  condition: "new";
  brand: string;
  googleProductCategory: string;
  productType: string;
  itemGroupId: string | null;
  color: string | null;
  shipping: { country: string; service: string; price: string; minHandling: number; maxHandling: number; minTransit: number; maxTransit: number };
};

const FEED_COLS = "id, sku, slug, name, model_code, color_label, kind, description, price_clp, compare_price_clp, image_url, gallery_images, options, stock, updated_at" as const;
type FeedRow = Pick<ProductRow, "id" | "sku" | "slug" | "name" | "model_code" | "color_label" | "kind" | "description" | "price_clp" | "compare_price_clp" | "image_url" | "gallery_images" | "options" | "stock" | "updated_at">;

const clp = (n: number) => `${n} CLP`;

/**
 * ¿La imagen responde? Merchant Center rechaza ítems con imagen caída y varias fotos antiguas
 * de cdn.shopify.com ya dan 404. Error de red o timeout = se da por buena (no vaciar el feed por un CDN lento).
 */
async function imageOk(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(4000), cache: "no-store" });
    return res.ok || res.status === 405;
  } catch {
    return true;
  }
}

/** Revisa todas las URLs con concurrencia acotada. */
async function checkImages(urls: string[], concurrency = 24): Promise<Map<string, boolean>> {
  const unique = [...new Set(urls)];
  const out = new Map<string, boolean>();
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, unique.length) }, async () => {
      while (next < unique.length) {
        const url = unique[next++];
        out.set(url, await imageOk(url));
      }
    }),
  );
  return out;
}

export type FeedResult = { items: FeedItem[]; skipped: { sku: string; slug: string; reason: string }[] };

/** Productos visibles (active = true, misma regla que la tienda), con su colección para product_type. */
export async function loadFeed(): Promise<FeedResult> {
  const supabase = createPublicClient();
  const [{ data: products, error }, { data: links }, { data: collections }, settings] = await Promise.all([
    supabase.from("products").select(FEED_COLS).eq("active", true).order("sku"),
    supabase.from("product_collections").select("product_id, collection_id"),
    supabase.from("collections").select("id, name, active, sort").eq("active", true).order("sort"),
    getSettings(),
  ]);
  if (error) throw new Error(`feed: ${error.message}`);
  const rows: FeedRow[] = products ?? [];

  const colName = new Map((collections ?? []).map((c) => [c.id, c.name]));
  const colsByProduct = new Map<string, string[]>();
  for (const l of links ?? []) {
    const name = colName.get(l.collection_id);
    if (!name) continue;
    colsByProduct.set(l.product_id, [...(colsByProduct.get(l.product_id) ?? []), name]);
  }
  const groupSize = new Map<string, number>();
  for (const p of rows) if (p.model_code) groupSize.set(p.model_code, (groupSize.get(p.model_code) ?? 0) + 1);

  const images = await checkImages(rows.flatMap((p) => [p.image_url, ...p.gallery_images].filter((u): u is string => Boolean(u))));

  const items: FeedItem[] = [];
  const skipped: FeedResult["skipped"] = [];
  for (const p of rows) {
    if (!p.image_url) { skipped.push({ sku: p.sku, slug: p.slug, reason: "sin imagen" }); continue; }
    if (!images.get(p.image_url)) { skipped.push({ sku: p.sku, slug: p.slug, reason: "imagen principal 404" }); continue; }
    const onSale = p.compare_price_clp !== null && p.compare_price_clp > p.price_clp;
    const kind = KIND_LABEL[p.kind];
    const firstCollection = colsByProduct.get(p.id)?.find((n) => n !== "Ofertas");
    items.push({
      id: p.sku || p.id,
      title: productTitle(p).replace(" · ", " - ").slice(0, 150),
      // Opciones (0010): el cliente elige en la ficha, p. ej. "Aumento: Neutros, +0.50 … +3.00".
      description: [plainText(p.description) || `${kind} ${p.name}.`, ...p.options.map((o) => `${o.name}: ${o.values.map((v) => v.label).join(", ")}.`)].join(" ").slice(0, 5000),
      link: absUrl(`/lentes/${p.slug}`),
      imageLink: p.image_url,
      additionalImageLinks: p.gallery_images.filter((u) => u !== p.image_url && images.get(u)).slice(0, 10),
      price: clp(onSale && p.compare_price_clp ? p.compare_price_clp : p.price_clp),
      salePrice: onSale ? clp(p.price_clp) : null,
      availability: p.stock > 0 ? "in stock" : "out of stock",
      inventory: Math.max(0, p.stock),
      condition: "new",
      brand: BRAND,
      googleProductCategory: GOOGLE_CATEGORY[p.kind],
      productType: firstCollection ? `${kind} > ${firstCollection}` : kind,
      itemGroupId: p.model_code && (groupSize.get(p.model_code) ?? 0) > 1 ? p.model_code : null,
      color: p.color_label,
      shipping: {
        country: SHIPPING_POLICY.country,
        service: "Despacho a domicilio",
        price: clp(shippingFor(p.price_clp, settings)),
        minHandling: SHIPPING_POLICY.handlingDays.min,
        maxHandling: SHIPPING_POLICY.handlingDays.max,
        minTransit: SHIPPING_POLICY.transitDays.min,
        maxTransit: SHIPPING_POLICY.transitDays.max,
      },
    });
  }
  if (skipped.length) console.warn(`[feeds] ${skipped.length} productos fuera del feed:`, skipped.map((s) => `${s.sku} (${s.reason})`).join(", "));
  return { items, skipped };
}

/* ----- Serializadores ----- */

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
  // Caracteres de control inválidos en XML 1.0.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

/** RSS 2.0 con el espacio de nombres g: de Google Merchant Center. */
export function toGoogleXml(items: FeedItem[]): string {
  const tag = (name: string, value: string | number | null | undefined) => (value === null || value === undefined || value === "" ? "" : `<g:${name}>${xml(String(value))}</g:${name}>`);
  const entries = items.map((it) => [
    "<item>",
    tag("id", it.id),
    `<title>${xml(it.title)}</title>`,
    `<description>${xml(it.description)}</description>`,
    `<link>${xml(it.link)}</link>`,
    tag("image_link", it.imageLink),
    ...it.additionalImageLinks.map((u) => tag("additional_image_link", u)),
    tag("availability", it.availability),
    tag("price", it.price),
    tag("sale_price", it.salePrice),
    tag("condition", it.condition),
    tag("brand", it.brand),
    tag("identifier_exists", "no"),
    tag("google_product_category", it.googleProductCategory),
    tag("product_type", it.productType),
    tag("item_group_id", it.itemGroupId),
    tag("color", it.color),
    `<g:shipping>${tag("country", it.shipping.country)}${tag("service", it.shipping.service)}${tag("price", it.shipping.price)}${tag("min_handling_time", it.shipping.minHandling)}${tag("max_handling_time", it.shipping.maxHandling)}${tag("min_transit_time", it.shipping.minTransit)}${tag("max_transit_time", it.shipping.maxTransit)}</g:shipping>`,
    "</item>",
  ].filter(Boolean).join(""));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    "<channel>",
    `<title>${xml(BRAND)}</title>`,
    `<link>${xml(absUrl("/"))}</link>`,
    `<description>${xml(`Catálogo de ${BRAND}`)}</description>`,
    ...entries,
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}

export const META_COLUMNS = [
  "id", "title", "description", "availability", "condition", "price", "sale_price", "link", "image_link", "additional_image_link",
  "brand", "google_product_category", "product_type", "item_group_id", "color", "quantity_to_sell_on_facebook", "shipping",
] as const;

const csvCell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV para el catálogo de Meta (Commerce Manager → Fuente de datos → URL programada). */
export function toMetaCsv(items: FeedItem[]): string {
  const rows = items.map((it) => {
    const record: Record<(typeof META_COLUMNS)[number], string | number | null> = {
      id: it.id,
      title: it.title,
      description: it.description,
      availability: it.availability,
      condition: it.condition,
      price: it.price,
      sale_price: it.salePrice,
      link: it.link,
      image_link: it.imageLink,
      additional_image_link: it.additionalImageLinks.join(","),
      brand: it.brand,
      google_product_category: it.googleProductCategory,
      product_type: it.productType,
      item_group_id: it.itemGroupId,
      color: it.color,
      quantity_to_sell_on_facebook: it.inventory,
      // Formato Meta: PAÍS:REGIÓN:SERVICIO:PRECIO (región vacía = todo el país).
      shipping: `${it.shipping.country}::${it.shipping.service}:${it.shipping.price}`,
    };
    return META_COLUMNS.map((c) => csvCell(record[c])).join(",");
  });
  return [META_COLUMNS.join(","), ...rows].join("\n") + "\n";
}

/* TikTok: catálogo en TikTok Ads Manager / Business Center → Catálogos → Fuente de datos → URL programada.
   Obligatorios: sku_id, title, description, availability, condition, price, link, image_link, brand. */
export const TIKTOK_COLUMNS = [
  "sku_id", "title", "description", "availability", "condition", "price", "sale_price", "link", "image_link", "additional_image_link",
  "brand", "google_product_category", "product_type", "item_group_id", "color",
] as const;

export function toTikTokCsv(items: FeedItem[]): string {
  const rows = items.map((it) => {
    const record: Record<(typeof TIKTOK_COLUMNS)[number], string | number | null> = {
      sku_id: it.id,
      title: it.title,
      description: it.description,
      availability: it.availability,
      condition: it.condition,
      price: it.price,
      sale_price: it.salePrice,
      link: it.link,
      image_link: it.imageLink,
      additional_image_link: it.additionalImageLinks.join(","),
      brand: it.brand,
      google_product_category: it.googleProductCategory,
      product_type: it.productType,
      item_group_id: it.itemGroupId,
      color: it.color,
    };
    return TIKTOK_COLUMNS.map((c) => csvCell(record[c])).join(",");
  });
  return [TIKTOK_COLUMNS.join(","), ...rows].join("\n") + "\n";
}
