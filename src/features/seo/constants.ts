import { DEFAULT_SETTINGS } from "@/features/cms/defaults";
import type { ProductKind } from "@/lib/supabase/database.types";

/**
 * Datos de marca y de políticas para SEO, JSON-LD y feeds.
 * Nombre, logo, correo, redes, WhatsApp y días de cambio salen de site_settings
 * (getSiteSettings() en src/features/cms, editable en /admin/contenido). Estas constantes son
 * solo el respaldo y lo que el CMS aún no modela (domicilio estructurado, rangos numéricos de plazos).
 */
export const BRAND = DEFAULT_SETTINGS.brand.name;
export const LOGO_PATH = DEFAULT_SETTINGS.brand.logo_url;
export const DEFAULT_OG_IMAGE = DEFAULT_SETTINGS.seo.og_image;
/** Domicilio publicado en /terminos (sección 1). Tienda exclusivamente online. */
export const ADDRESS = { streetAddress: "Av. Sergio Viera de Mello 4524", addressLocality: "Macul", addressRegion: "Región Metropolitana", addressCountry: "CL" } as const;

export const KIND_LABEL: Record<ProductKind, string> = { sol: "Anteojos de sol", optico: "Anteojos ópticos", lectura: "Anteojos de lectura" };

/** Taxonomía de Google: 178 = Sunglasses; 524 = Eyeglasses (ópticos y lectura). */
export const GOOGLE_CATEGORY: Record<ProductKind, string> = {
  sol: "Apparel & Accessories > Clothing Accessories > Sunglasses",
  optico: "Health & Beauty > Personal Care > Vision Care > Eyeglasses",
  lectura: "Health & Beauty > Personal Care > Vision Care > Eyeglasses",
};

/**
 * Plazos y política de cambios tal como se publican en /envios y /terminos
 * (src/app/(site)/envios/page.tsx y terminos/page.tsx, sección 4). Si cambian ahí, cambiar aquí.
 * El costo del despacho y el mínimo para envío gratis salen de `shop_settings`.
 */
export const SHIPPING_POLICY = {
  country: "CL",
  /** Pagado antes de las 14:00 en día hábil → se prepara el mismo día. */
  handlingDays: { min: 0, max: 1 },
  /** RM 1 a 3 días hábiles; regiones 2 a 5 días hábiles (política de envío de allister-eyewear.com). */
  transitDays: { min: 1, max: 5 },
} as const;

export const RETURN_POLICY = {
  /** Respaldo; el valor vigente es site_settings.policies.return_days. */
  days: DEFAULT_SETTINGS.policies.return_days,
  path: "/terminos#cambios",
} as const;

/** Costo de despacho para una compra de un solo producto a `price` (envío gratis sobre el mínimo). */
export function shippingFor(price: number, settings: { shipping_clp: number; free_shipping_min_clp: number }): number {
  return price >= settings.free_shipping_min_clp ? 0 : settings.shipping_clp;
}

/** Teléfono E.164 a partir del número de WhatsApp guardado sin "+" (p. ej. 56950006843). */
export const toE164 = (digits: string) => `+${digits.replace(/\D/g, "")}`;

/** Texto plano para descripciones: sin etiquetas HTML, sin viñetas ni separadores, espacios colapsados. */
export function plainText(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/(^|\n)#{2,3}\s+/g, "$1")
    .replace(/&nbsp;/g, " ")
    .replace(/[_=\-–—]{4,}/g, " ")
    .replace(/(^|\s)[•·]\s*/g, "$1")
    // Formato de catalog/rich-text: **negrita**, [texto](https://…) y tablas "| a | b |".
    .replace(/\*\*/g, "")
    .replace(/\[([^\]\n]+)\]\(https:\/\/[^)\s]+\)/g, "$1")
    .replace(/\|\s*:?-{3,}:?\s*(?=\|)/g, "|")
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Recorta en el último espacio antes de `max` y agrega "…". */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/** "Emma Jaspeados Marrón / Beige" + "Jaspeados Marrón / Beige" → "Emma · Jaspeados Marrón / Beige". */
export function productTitle(p: { name: string; color_label: string | null }): string {
  const color = p.color_label?.trim();
  if (!color) return p.name;
  const base = p.name.toLowerCase().endsWith(color.toLowerCase()) ? p.name.slice(0, -color.length).trim() : p.name;
  return base ? `${base} · ${color}` : p.name;
}
