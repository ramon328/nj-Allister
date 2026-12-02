import { publicEnv } from "@/lib/env";
import { formatCLP } from "@/lib/format";
import type { ProductRow, ShopSettingsRow } from "@/lib/supabase/database.types";
import type { SiteSettings } from "@/features/cms/schemas";
import type { JsonLdObject } from "./json-ld";
import { ADDRESS, KIND_LABEL, RETURN_POLICY, SHIPPING_POLICY, plainText, shippingFor, toE164 } from "./constants";

/** URL absoluta a partir de una ruta del sitio. */
export const absUrl = (path: string) => (/^https?:\/\//.test(path) ? path : `${publicEnv.siteUrl}${path.startsWith("/") ? "" : "/"}${path}`);

const orgId = () => `${publicEnv.siteUrl}/#organization`;
type Settings = Pick<ShopSettingsRow, "shipping_clp" | "free_shipping_min_clp" | "whatsapp">;

/** Marca, logo, correo, redes y WhatsApp vienen de site_settings (getSiteSettings()). */
export function organizationLd(site: SiteSettings): JsonLdObject {
  const { brand, contact, socials } = site;
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": orgId(),
    name: brand.name,
    legalName: brand.legal_name || undefined,
    url: absUrl("/"),
    logo: absUrl(brand.logo_url),
    email: contact.email,
    sameAs: [socials.instagram, socials.facebook, socials.tiktok].filter(Boolean),
    address: { "@type": "PostalAddress", ...ADDRESS },
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer service",
      telephone: toE164(contact.whatsapp),
      email: contact.email,
      areaServed: "CL",
      availableLanguage: "es",
    },
    hasMerchantReturnPolicy: returnPolicyLd(site),
  };
}

export function websiteLd(site: SiteSettings): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${publicEnv.siteUrl}/#website`,
    name: site.brand.name,
    url: absUrl("/"),
    inLanguage: "es-CL",
    publisher: { "@id": orgId() },
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${absUrl("/coleccion")}?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}

export function breadcrumbLd(items: { name: string; path: string }[]): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: absUrl(it.path) })),
  };
}

export function faqLd(faqs: { q: string; a: string }[]): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}

/** Política de /terminos#cambios (días de site_settings.policies), en Chile. Costo y modo de devolución no publicados: se omiten. */
function returnPolicyLd(site: SiteSettings): JsonLdObject {
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: SHIPPING_POLICY.country,
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: site.policies.return_days ?? RETURN_POLICY.days,
    merchantReturnLink: absUrl(RETURN_POLICY.path),
  };
}

function shippingLd(price: number, settings: Settings): JsonLdObject {
  const days = (r: { min: number; max: number }) => ({ "@type": "QuantitativeValue", minValue: r.min, maxValue: r.max, unitCode: "DAY" });
  return {
    "@type": "OfferShippingDetails",
    shippingRate: { "@type": "MonetaryAmount", value: shippingFor(price, settings), currency: "CLP" },
    shippingDestination: { "@type": "DefinedRegion", addressCountry: SHIPPING_POLICY.country },
    deliveryTime: { "@type": "ShippingDeliveryTime", handlingTime: days(SHIPPING_POLICY.handlingDays), transitTime: days(SHIPPING_POLICY.transitDays) },
  };
}

/** Sin fecha de término de precio en la base: vigencia móvil de 30 días (la ficha se regenera antes). */
const priceValidUntil = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

export function productLd(p: ProductRow, images: string[], settings: Settings, site: SiteSettings): JsonLdObject {
  const url = absUrl(`/lentes/${p.slug}`);
  const onSale = p.compare_price_clp !== null && p.compare_price_clp > p.price_clp;
  const description = plainText(p.description) || `${KIND_LABEL[p.kind]} ${p.name}. Envío a todo Chile, gratis desde ${formatCLP(settings.free_shipping_min_clp)}.`;
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${url}#product`,
    name: p.name,
    description: description.slice(0, 5000),
    sku: p.sku,
    image: images,
    url,
    brand: { "@type": "Brand", name: site.brand.name },
    category: KIND_LABEL[p.kind],
    color: p.color_label ?? undefined,
    inProductGroupWithID: p.model_code ?? undefined,
    offers: {
      "@type": "Offer",
      url,
      sku: p.sku,
      price: p.price_clp,
      priceCurrency: "CLP",
      priceValidUntil: priceValidUntil(),
      availability: p.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
      priceSpecification: onSale
        ? { "@type": "UnitPriceSpecification", priceType: "https://schema.org/StrikethroughPrice", price: p.compare_price_clp, priceCurrency: "CLP" }
        : undefined,
      seller: { "@id": orgId() },
      shippingDetails: shippingLd(p.price_clp, settings),
      hasMerchantReturnPolicy: returnPolicyLd(site),
    },
  };
}
