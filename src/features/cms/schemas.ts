import { z } from "zod";

/* Contrato del CMS "Contenido del sitio": un esquema Zod por tipo de sección, menús, FAQ y ajustes.
   Compartido entre servidor (validación de acciones) y cliente (formularios del panel). Sin dependencias de servidor. */

export const SECTION_TYPES = ["hero", "category_tiles", "product_row", "banner", "benefits", "editorial", "faq", "instagram", "text", "prose", "social_reels"] as const;
export type SectionType = (typeof SECTION_TYPES)[number];

export const SECTION_LABEL: Record<SectionType, string> = {
  hero: "Portada principal (hero)",
  category_tiles: "Categorías",
  product_row: "Fila de productos",
  banner: "Banner de temporada",
  benefits: "Beneficios",
  editorial: "Artículos del blog",
  faq: "Preguntas frecuentes",
  instagram: "Instagram",
  text: "Texto libre",
  prose: "Página de texto",
  social_reels: "Reels que venden",
};

/** Descripción corta de cada tipo para la biblioteca "Agregar sección" del editor. */
export const SECTION_DESCRIPTION: Record<SectionType, string> = {
  hero: "Foto a pantalla completa con título grande y hasta dos botones. Ideal para abrir la portada.",
  category_tiles: "Tarjetas con foto para entrar a cada colección.",
  product_row: "Una fila de productos: destacados, ofertas o una colección.",
  banner: "Foto ancha con título, texto y un botón. Para campañas o temporadas.",
  benefits: "Íconos con envío, pago, garantía y ayuda. Da confianza antes de comprar.",
  editorial: "Tarjetas con artículos del blog.",
  faq: "Preguntas frecuentes desplegables.",
  instagram: "Grilla de fotos con enlace a Instagram.",
  text: "Un título y párrafos. Para anuncios o un mensaje corto.",
  prose: "Página de texto con subtítulos, listas y foto opcional. Para Nosotros, Envíos o textos legales.",
  social_reels: "Reels verticales de Instagram con el lente que aparece y botón para comprarlo. Se alimenta de Marketing → Contenido social.",
};

/* -------------------------------- páginas -------------------------------- */

/** Páginas armadas con secciones en el editor. `path` = dónde se ven (vista previa y sitio). */
export const CMS_PAGES = [
  { key: "home", label: "Portada", path: "/" },
  { key: "nosotros", label: "Nosotros", path: "/nosotros" },
  { key: "envios", label: "Envíos y cambios", path: "/envios" },
  { key: "terminos", label: "Términos y condiciones", path: "/terminos" },
  { key: "privacidad", label: "Política de privacidad", path: "/privacidad" },
  { key: "promocion-2x1", label: "Promoción 2x1", path: "/promocion-2x1" },
] as const;
export type CmsPageKey = (typeof CMS_PAGES)[number]["key"];
export const CMS_PAGE_KEYS = CMS_PAGES.map((p) => p.key) as [CmsPageKey, ...CmsPageKey[]];
export const isCmsPage = (k: string): k is CmsPageKey => (CMS_PAGE_KEYS as readonly string[]).includes(k);

export const MENU_KEYS = ["header", "mobile", "footer_1", "footer_2", "footer_3"] as const;
export type MenuKey = (typeof MENU_KEYS)[number];
export const MENU_LABEL: Record<MenuKey, string> = {
  header: "Menú superior (escritorio)",
  mobile: "Menú móvil",
  footer_1: "Footer · columna 1",
  footer_2: "Footer · columna 2",
  footer_3: "Footer · columna Contacto (enlaces extra)",
};

export const FAQ_PLACEMENTS = ["home", "envios", "producto"] as const;
export type FaqPlacement = (typeof FAQ_PLACEMENTS)[number];
export const FAQ_PLACEMENT_LABEL: Record<FaqPlacement, string> = { home: "Portada", envios: "Envíos", producto: "Ficha de producto" };

/* ------------------------------- primitivas ------------------------------- */

const req = (max: number) => z.string().trim().min(1, "Obligatorio.").max(max, `Máximo ${max} caracteres.`);
const opt = (max: number) => z.string().trim().max(max, `Máximo ${max} caracteres.`).default("");

/** Links: rutas internas, https, mailto, tel o anclas. Nada de javascript: ni data:. */
export const hrefSchema = z
  .string()
  .trim()
  .min(1, "Obligatorio.")
  .max(500)
  .refine((v) => /^(\/(?!\/)[^\s]*|#[\w-]+|https:\/\/[^\s]+|mailto:[^\s@]+@[^\s@]+|tel:\+?[\d\s-]+)$/.test(v), "Usa una ruta que empiece con / o una URL https://.");

const supabaseHost = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();

/** Fotos: assets del sitio o archivos de los buckets públicos `sitio`/`productos` (el optimizador de imágenes solo acepta esos orígenes). */
export function isAllowedSiteImage(src: string): boolean {
  if (src.includes("..")) return false;
  if (/^\/assets\/[\w\-./]+\.(jpg|jpeg|png|webp|avif)$/i.test(src)) return true;
  const m = /^https:\/\/([^/]+)\/storage\/v1\/object\/public\/(sitio|productos)\/[\w\-./]+$/.exec(src);
  return Boolean(m && (!supabaseHost || m[1] === supabaseHost));
}
export const imageSrcSchema = z.string().trim().min(1, "Sube o elige una foto.").max(600).refine(isAllowedSiteImage, "Sube la foto aquí (o usa una ruta /assets/…).");

export const focalSchema = z
  .string()
  .trim()
  .max(12)
  .regex(/^$|^\d{1,3}% \d{1,3}%$/, "Formato: 60% 40%.")
  .default("");

export const imgSchema = z.object({
  src: imageSrcSchema,
  alt: req(180).describe("Describe la foto para lectores de pantalla y Google."),
  focal: focalSchema,
});
export type Img = z.infer<typeof imgSchema>;

export const linkSchema = z.object({ label: req(60), href: hrefSchema });
export type Link = z.infer<typeof linkSchema>;

/** Link cuyo texto admite variables; si alguna queda vacía se usa `fallback_label`. */
const tokenLinkSchema = linkSchema.extend({ fallback_label: opt(60) });

const slugSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, "Slug inválido.");

/* ------------------------------ secciones ------------------------------ */

/** Foto opcional: vacía o una foto válida con su texto alternativo. */
export const optionalImgSchema = z
  .object({
    src: z.union([z.literal(""), imageSrcSchema]).default(""),
    alt: opt(180),
    focal: focalSchema,
  })
  .refine((i) => !i.src || i.alt.length > 0, { message: "Describe la foto (texto alternativo).", path: ["alt"] });
const NO_IMG = { src: "", alt: "", focal: "" };

/** Botón opcional: sin texto ni enlace no se pinta; si tiene uno, pide el otro. */
const ctaFields = { cta_label: opt(60), cta_href: z.union([z.literal(""), hrefSchema]).default("") };
const ctaComplete = (d: { cta_label: string; cta_href: string }) => !d.cta_label === !d.cta_href;
const ctaIssue = { message: "Completa el texto y el enlace del botón (o deja ambos vacíos).", path: ["cta_href"] };

/** Diapositiva extra del hero (la primera son los campos principales de la sección). */
export const heroSlideSchema = z
  .object({
    image: imgSchema,
    image_mobile: optionalImgSchema.default(NO_IMG),
    offer: opt(120),
    title: req(60),
    title_em: opt(60),
    lead: opt(280),
    ...ctaFields,
  })
  .refine(ctaComplete, ctaIssue);
export type HeroSlide = z.infer<typeof heroSlideSchema>;

export const heroDataSchema = z.object({
  offer: opt(120),
  title: req(60),
  title_em: opt(60),
  lead: opt(280),
  image: imgSchema,
  /** Recorte vertical para celular (opcional; si falta se usa `image` con su punto focal). */
  image_mobile: optionalImgSchema.default(NO_IMG),
  ctas: z.array(tokenLinkSchema.extend({ variant: z.enum(["light", "ghost-light"]) })).max(2, "Máximo 2 botones."),
  /** Con diapositivas el hero pasa a ser un carrusel (la primera = los campos de arriba). */
  slides: z.array(heroSlideSchema).max(6, "Máximo 6 diapositivas extra.").default([]),
});

export const categoryTilesDataSchema = z.object({
  title: req(60),
  title_em: opt(60),
  link: linkSchema,
  /** Vacío = todas las colecciones visibles, en su orden. */
  collections: z.array(slugSchema).max(12).default([]),
});

export const PRODUCT_SOURCES = ["destacados", "ofertas", "coleccion"] as const;
export const PRODUCT_SOURCE_LABEL: Record<(typeof PRODUCT_SOURCES)[number], string> = { destacados: "Destacados en portada", ofertas: "Con precio rebajado", coleccion: "Una colección" };

export const productRowDataSchema = z
  .object({
    anchor: z.string().trim().toLowerCase().regex(/^$|^[a-z][a-z0-9-]{1,40}$/, "Solo letras minúsculas, números y guiones.").default(""),
    title: req(60),
    title_em: opt(60),
    source: z.enum(PRODUCT_SOURCES),
    collection_slug: z.string().trim().toLowerCase().max(64).default(""),
    limit: z.coerce.number().int().refine((n) => n === 4 || n === 8 || n === 12, "Elige 4, 8 o 12."),
    link: tokenLinkSchema,
  })
  .refine((d) => d.source !== "coleccion" || /^[a-z0-9][a-z0-9-]{1,63}$/.test(d.collection_slug), { message: "Elige la colección.", path: ["collection_slug"] });

export const BANNER_LAYOUTS = ["overlay", "poster", "duo"] as const;
export type BannerLayout = (typeof BANNER_LAYOUTS)[number];
export const BANNER_LAYOUT_LABEL: Record<BannerLayout, string> = {
  overlay: "Foto con el texto encima",
  poster: "Imagen con el texto ya incluido (solo botón)",
  duo: "Dos tarjetas lado a lado",
};

/** Segunda tarjeta del diseño "duo". */
export const bannerSideSchema = z
  .object({
    image: optionalImgSchema.default(NO_IMG),
    title: opt(60),
    title_em: opt(60),
    text: opt(240),
    ...ctaFields,
  })
  .refine(ctaComplete, ctaIssue);

export const bannerDataSchema = z
  .object({
    /** overlay = foto a sangre con texto; poster = la imagen ya trae el texto (el título solo lo leen Google y lectores de pantalla); duo = dos tarjetas. */
    layout: z.enum(BANNER_LAYOUTS).default("overlay"),
    image: imgSchema,
    /** Versión para celular (opcional): otro recorte o, en "poster", la pieza vertical. */
    image_mobile: optionalImgSchema.default(NO_IMG),
    title: req(60),
    title_em: opt(60),
    text: opt(240),
    cta: linkSchema,
    side: bannerSideSchema.default({ image: NO_IMG, title: "", title_em: "", text: "", cta_label: "", cta_href: "" }),
  })
  .refine((d) => d.layout !== "duo" || Boolean(d.side.image.src), { message: "Sube la foto de la segunda tarjeta.", path: ["side", "image", "src"] })
  .refine((d) => d.layout !== "duo" || Boolean(d.side.title), { message: "Escribe el título de la segunda tarjeta.", path: ["side", "title"] });

export const BENEFIT_ICONS = ["ship", "pay", "guarantee", "uv", "chat", "polarized", "design", "case"] as const;
export const BENEFIT_ICON_LABEL: Record<(typeof BENEFIT_ICONS)[number], string> = { ship: "Camión (envío)", pay: "Tarjeta (pago)", guarantee: "Sello (garantía)", uv: "Sol (UV)", chat: "Globo (ayuda)", polarized: "Lente (polarizado)", design: "Diamante (diseño)", case: "Estuche" };

export const benefitsDataSchema = z.object({
  items: z
    .array(
      z.object({
        icon: z.enum(BENEFIT_ICONS),
        title: req(60),
        text: opt(140),
        href: z.union([z.literal(""), hrefSchema]).default(""),
      }),
    )
    .min(1, "Agrega al menos un beneficio.")
    .max(6, "Máximo 6."),
});

export const editorialDataSchema = z.object({
  title: req(60),
  title_em: opt(60),
  link: linkSchema,
  items: z
    .array(
      z.object({
        title: req(120),
        href: hrefSchema,
        img: imageSrcSchema,
        category: opt(40),
        date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD."),
      }),
    )
    .min(1, "Agrega al menos un artículo.")
    .max(8, "Máximo 8."),
});

export const faqDataSchema = z.object({
  title: req(60),
  title_em: opt(60),
  link: linkSchema,
  placement: z.enum(FAQ_PLACEMENTS),
});

export const instagramDataSchema = z.object({
  title: req(60),
  link: linkSchema,
  follow_label: req(60),
  images: z.array(imgSchema).min(1, "Agrega al menos una foto.").max(12, "Máximo 12 fotos."),
});

export const textDataSchema = z.object({
  title: opt(80),
  title_em: opt(80),
  body: req(4000),
});

export const proseDataSchema = z.object({
  eyebrow: opt(60),
  title: req(80),
  title_em: opt(80),
  /** Texto con formato simple: "## Subtítulo", "- lista", **negrita**, [enlace](/ruta) y variables. */
  body: req(12000),
  image: optionalImgSchema.default(NO_IMG),
});

export const REELS_SOURCES = ["most_viewed", "featured", "manual"] as const;
export const REELS_SOURCE_LABEL: Record<(typeof REELS_SOURCES)[number], string> = {
  most_viewed: "Los más vistos",
  featured: "Destacados en Contenido social",
  manual: "Orden manual de Contenido social",
};

export const socialReelsDataSchema = z.object({
  title: req(60),
  title_em: opt(60),
  subtitle: opt(160),
  source: z.enum(REELS_SOURCES).default("most_viewed"),
  limit: z.coerce.number().int().refine((n) => n === 4 || n === 6 || n === 8 || n === 12, "Elige 4, 6, 8 o 12."),
});
export const SOCIAL_REELS_TEMPLATE = { title: "Compra el look", title_em: "de nuestros reels.", subtitle: "Los lentes que salen en nuestros videos de Instagram, listos para tu carro.", source: "most_viewed", limit: 8 } as const;

export const sectionDataSchemas = {
  hero: heroDataSchema,
  category_tiles: categoryTilesDataSchema,
  product_row: productRowDataSchema,
  banner: bannerDataSchema,
  benefits: benefitsDataSchema,
  editorial: editorialDataSchema,
  faq: faqDataSchema,
  instagram: instagramDataSchema,
  text: textDataSchema,
  prose: proseDataSchema,
  social_reels: socialReelsDataSchema,
} satisfies Record<SectionType, z.ZodType>;

export type SectionDataMap = { [K in SectionType]: z.infer<(typeof sectionDataSchemas)[K]> };
export type HeroData = SectionDataMap["hero"];
export type CategoryTilesData = SectionDataMap["category_tiles"];
export type ProductRowData = SectionDataMap["product_row"];
export type BannerData = SectionDataMap["banner"];
export type BenefitsData = SectionDataMap["benefits"];
export type EditorialData = SectionDataMap["editorial"];
export type FaqSectionData = SectionDataMap["faq"];
export type InstagramData = SectionDataMap["instagram"];
export type TextData = SectionDataMap["text"];
export type ProseData = SectionDataMap["prose"];
export type SocialReelsData = SectionDataMap["social_reels"];

/** Sección ya validada y lista para pintar. */
export type Section = { [K in SectionType]: { id: string; type: K; data: SectionDataMap[K] } }[SectionType];

export function parseSectionData<K extends SectionType>(type: K, data: unknown) {
  return sectionDataSchemas[type].safeParse(data) as z.ZodSafeParseResult<SectionDataMap[K]>;
}

/** Ventana de publicación (ISO o vacío). */
export const windowSchema = z
  .object({
    starts_at: z.union([z.literal(""), z.iso.datetime({ offset: true })]).default(""),
    ends_at: z.union([z.literal(""), z.iso.datetime({ offset: true })]).default(""),
  })
  .refine((w) => !w.starts_at || !w.ends_at || new Date(w.starts_at) < new Date(w.ends_at), { message: "El fin debe ser posterior al inicio.", path: ["ends_at"] });

/* -------------------------------- menús -------------------------------- */

export const menuItemSchema = z.object({ label: req(40), href: hrefSchema, highlight: z.boolean().default(false) });
export type MenuItem = z.infer<typeof menuItemSchema>;
export const menuDataSchema = z.object({ title: opt(40), items: z.array(menuItemSchema).max(14, "Máximo 14 enlaces.") });
export type MenuData = z.infer<typeof menuDataSchema>;
export type Menus = Record<MenuKey, MenuData>;

/* --------------------------------- FAQ --------------------------------- */

export const faqSchema = z.object({
  question: req(200),
  answer: req(2000),
  placements: z.array(z.enum(FAQ_PLACEMENTS)).min(1, "Elige dónde aparece.").max(3),
  visible: z.boolean().default(true),
});
export type FaqInput = z.infer<typeof faqSchema>;
export type Faq = FaqInput & { id: string; position: number };

/* ------------------------------- ajustes ------------------------------- */

export const brandSchema = z.object({
  name: req(60),
  legal_name: opt(120),
  claim: opt(160),
  logo_url: imageSrcSchema,
  logo_light_url: imageSrcSchema,
  favicon_url: imageSrcSchema,
});

export const contactSchema = z.object({
  whatsapp: z.string().trim().transform((v) => v.replace(/\D/g, "")).pipe(z.string().regex(/^\d{8,15}$/, "Solo números, con código de país (56…).")),
  phone_display: opt(30),
  hours: opt(80),
  email: z.email("Correo inválido.").max(120),
  email_note: opt(80),
  address: opt(200),
  address_note: opt(120),
  address_detail: opt(160),
});

const socialUrl = z.union([z.literal(""), z.string().trim().max(200).regex(/^https:\/\/[^\s]+$/, "URL https://…")]).default("");
export const socialsSchema = z.object({
  instagram: socialUrl,
  instagram_handle: z.string().trim().max(40).regex(/^$|^@[\w.]{1,39}$/, "Formato @usuario.").default(""),
  tiktok: socialUrl,
  facebook: socialUrl,
});

export const policiesSchema = z.object({
  warranty_years: z.coerce.number().int().min(0).max(10),
  return_days: z.coerce.number().int().min(0).max(120),
  cutoff_hour: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Formato HH:MM."),
  rm_days: req(20),
  regions_days: req(20),
  payments_title: opt(60),
  payments_text: opt(160),
});

export const seoSchema = z.object({
  title_default: req(90),
  title_template: req(60).refine((v) => v.includes("%s"), "Debe incluir %s (ahí va el título de cada página)."),
  description: req(300),
  og_image: imageSrcSchema,
});

export const SETTINGS_GROUPS = ["brand", "contact", "socials", "policies", "seo"] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];
export const settingsGroupSchemas = { brand: brandSchema, contact: contactSchema, socials: socialsSchema, policies: policiesSchema, seo: seoSchema } satisfies Record<SettingsGroup, z.ZodType>;

export type SiteSettings = {
  brand: z.infer<typeof brandSchema>;
  contact: z.infer<typeof contactSchema>;
  socials: z.infer<typeof socialsSchema>;
  policies: z.infer<typeof policiesSchema>;
  seo: z.infer<typeof seoSchema>;
};

/* ------------------------------ resultados ------------------------------ */

/** Otro admin publicó después de que abriste el editor: cuándo y quién. */
export type PublishConflict = { at: string; by: string };
export type CmsResult<T = undefined> = { ok: true; message: string; data?: T } | { ok: false; message: string; fieldErrors?: Record<string, string>; conflict?: PublishConflict };

/** Errores por ruta ("ctas.0.href") para pintarlos junto a cada campo. */
export function issuesByPath(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of error.issues) {
    const key = i.path.map(String).join(".") || "_";
    if (!out[key]) out[key] = i.message;
  }
  return out;
}
