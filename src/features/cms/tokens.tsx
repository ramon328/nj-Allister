import type { ReactNode } from "react";
import { formatCLP } from "@/lib/format";
import { prettyPhone, waHref } from "@/features/mail/templates/helpers";
import type { SiteSettings } from "./schemas";

/* Variables {así} dentro de los textos del CMS: un solo lugar para cifras y contacto
   (si cambia el envío gratis o la garantía, todos los textos se actualizan solos). */

export type TokenVars = Record<string, string>;

export const TOKEN_HELP: Array<[string, string]> = [
  ["{envio}", "Costo de despacho"],
  ["{envio_gratis_desde}", "Monto para envío gratis"],
  ["{garantia_anos}", "Años de garantía"],
  ["{dias_cambio}", "Días para cambios"],
  ["{hora_corte}", "Hora de corte de despacho"],
  ["{plazo_rm}", "Plazo Región Metropolitana"],
  ["{plazo_regiones}", "Plazo regiones"],
  ["{whatsapp}", "WhatsApp visible"],
  ["{whatsapp_url}", "Link de WhatsApp"],
  ["{email}", "Correo de contacto"],
  ["{razon_social}", "Razón social (o nombre de la tienda)"],
  ["{direccion}", "Dirección"],
  ["{nota_direccion}", "Nota de la dirección"],
  ["{total_modelos}", "Cantidad de modelos (solo portada)"],
  ["{etiqueta_oferta}", "Etiqueta de la colección Ofertas (solo portada)"],
];

/** WhatsApp visible: el override del admin o el formato chileno de los dígitos. */
export const phoneLabel = (c: SiteSettings["contact"]) => c.phone_display.trim() || prettyPhone(c.whatsapp);
export const whatsappUrl = (c: SiteSettings["contact"]) => waHref(c.whatsapp);

export function baseVars(site: SiteSettings, shop: { shipping: number; freeShippingMin: number }): TokenVars {
  return {
    envio: formatCLP(shop.shipping),
    envio_gratis_desde: formatCLP(shop.freeShippingMin),
    garantia_anos: String(site.policies.warranty_years),
    dias_cambio: String(site.policies.return_days),
    hora_corte: site.policies.cutoff_hour,
    plazo_rm: site.policies.rm_days,
    plazo_regiones: site.policies.regions_days,
    whatsapp: phoneLabel(site.contact),
    whatsapp_url: whatsappUrl(site.contact),
    email: site.contact.email,
    razon_social: site.brand.legal_name || site.brand.name,
    direccion: site.contact.address,
    nota_direccion: site.contact.address_note,
  };
}

const TOKEN = /\{([a-z_]+)\}/g;

/** Reemplaza las variables conocidas; las desconocidas quedan tal cual. */
export function fill(text: string, vars: TokenVars): string {
  return text.replace(TOKEN, (m, k: string) => (k in vars ? vars[k] : m));
}

/** Como `fill`, pero si alguna variable usada quedó vacía devuelve `fallback` (si hay). */
export function fillOr(text: string, vars: TokenVars, fallback?: string): string {
  let empty = false;
  const out = text.replace(TOKEN, (m, k: string) => {
    if (!(k in vars)) return m;
    if (!vars[k]) empty = true;
    return vars[k];
  });
  return empty && fallback ? fallback : out;
}

const INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*/g;
const SAFE_HREF = /^(\/(?!\/)|#|https:\/\/|mailto:|tel:)/;

/** Texto con [enlaces](/ruta) y **negrita** → nodos React (sin HTML crudo). Los href inseguros quedan como texto. */
export function richText(text: string, vars: TokenVars): ReactNode[] {
  const src = fill(text, vars);
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of src.matchAll(INLINE)) {
    const i = m.index ?? 0;
    if (i > last) out.push(src.slice(last, i));
    const [, label, href, bold] = m;
    if (bold !== undefined) out.push(<strong key={i}>{bold}</strong>);
    else out.push(SAFE_HREF.test(href) ? <a key={i} href={href}>{label}</a> : label);
    last = i + m[0].length;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

/** Párrafos (línea en blanco) con enlaces. */
export function richParagraphs(text: string, vars: TokenVars): ReactNode[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p, i) => <p key={i}>{richText(p, vars)}</p>);
}

const HEADING = /^(#{2,3})\s+(.+?)(?:\s*\{#([a-z0-9-]{1,40})\})?$/;

/**
 * Bloques con formato simple (lo que escribe el editor de "Página de texto"):
 *   "## Subtítulo" (opcional "{#ancla}"), "### Sub-subtítulo", líneas "- " = lista,
 *   línea en blanco = párrafo nuevo; dentro, **negrita**, [enlaces](/ruta) y variables.
 */
export function richBlocks(text: string, vars: TokenVars): ReactNode[] {
  const out: ReactNode[] = [];
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  blocks.forEach((b, i) => {
    let lines = b.split("\n");
    const h = HEADING.exec(lines[0].trim());
    if (h) {
      const content = richText(h[2], vars);
      out.push(h[1] === "##" ? <h2 key={`${i}h`} id={h[3]}>{content}</h2> : <h3 key={`${i}h`} id={h[3]}>{content}</h3>);
      lines = lines.slice(1);
      if (!lines.length) return;
    }
    if (lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
      out.push(<ul key={i}>{lines.map((l, k) => <li key={k}>{richText(l.trim().replace(/^[-*]\s+/, ""), vars)}</li>)}</ul>);
      return;
    }
    out.push(<p key={i}>{lines.map((l, k) => <span key={k}>{k > 0 ? <br /> : null}{richText(l, vars)}</span>)}</p>);
  });
  return out;
}

/** "2026-02-04" → "4 feb 2026". */
const dateFmt = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const dateLabel = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d).replace(/\./g, "");
};
