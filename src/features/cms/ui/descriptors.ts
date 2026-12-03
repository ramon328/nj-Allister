import { BANNER_LAYOUTS, BANNER_LAYOUT_LABEL, BENEFIT_ICONS, BENEFIT_ICON_LABEL, FAQ_PLACEMENTS, FAQ_PLACEMENT_LABEL, PRODUCT_SOURCES, PRODUCT_SOURCE_LABEL, REELS_SOURCES, REELS_SOURCE_LABEL, type SectionType } from "../schemas";

/* Formulario de cada tipo de sección, descrito como datos: el editor genérico (fields.tsx) lo pinta.
   Las claves y límites calzan con los esquemas Zod de schemas.ts (que validan de nuevo en el servidor). */

export type Option = { value: string; label: string };

export type FieldDesc =
  | { kind: "text"; key: string; label: string; max: number; hint?: string; rows?: number; tokens?: boolean; rich?: boolean }
  | { kind: "select"; key: string; label: string; options: Option[]; numeric?: boolean; hint?: string }
  | { kind: "image"; key: string; label: string; minWidth?: number; optional?: boolean }
  | { kind: "href"; key: string; label: string; hint?: string; optional?: boolean }
  | { kind: "imageSrc"; key: string; label: string }
  | { kind: "link"; key: string; label: string; fallback?: boolean; tokens?: boolean }
  | { kind: "date"; key: string; label: string }
  | { kind: "collections"; key: string; label: string; hint?: string }
  | { kind: "group"; key: string; label: string; hint?: string; fields: FieldDesc[] }
  | { kind: "list"; key: string; label: string; item: string; max: number; fields: FieldDesc[]; blank: () => unknown };

const opts = <T extends string>(values: readonly T[], labels: Record<T, string>): Option[] => values.map((v) => ({ value: v, label: labels[v] }));

/** Botón opcional (texto + destino): vacío = sin botón. */
const optionalCtaFields: FieldDesc[] = [
  { kind: "text", key: "cta_label", label: "Texto del botón (opcional)", max: 60 },
  { kind: "href", key: "cta_href", label: "Destino del botón", optional: true },
];

const titleFields = (em = true): FieldDesc[] => [
  { kind: "text", key: "title", label: "Título", max: 60 },
  ...(em ? [{ kind: "text", key: "title_em", label: "Título (parte destacada, en dorado)", max: 60 } as FieldDesc] : []),
];

export const SECTION_FORMS: Record<SectionType, FieldDesc[]> = {
  hero: [
    { kind: "image", key: "image", label: "Foto de fondo", minWidth: 1600 },
    { kind: "text", key: "offer", label: "Frase de oferta (arriba del título)", max: 120, tokens: true },
    { kind: "text", key: "title", label: "Título (primera línea)", max: 60 },
    { kind: "text", key: "title_em", label: "Título (segunda línea, en dorado)", max: 60 },
    { kind: "text", key: "lead", label: "Bajada", max: 280, rows: 3 },
    {
      kind: "list",
      key: "ctas",
      label: "Botones",
      item: "Botón",
      max: 2,
      fields: [
        { kind: "link", key: "", label: "Botón", fallback: true, tokens: true },
        { kind: "select", key: "variant", label: "Estilo", options: [{ value: "light", label: "Claro (principal)" }, { value: "ghost-light", label: "Transparente" }] },
      ],
      blank: () => ({ label: "Ver colección", href: "/coleccion", variant: "ghost-light", fallback_label: "" }),
    },
    { kind: "image", key: "image_mobile", label: "Foto para celular (opcional, vertical)", minWidth: 1080, optional: true },
    {
      kind: "list",
      key: "slides",
      label: "Más diapositivas (carrusel)",
      item: "Diapositiva",
      max: 6,
      fields: [
        { kind: "image", key: "image", label: "Foto", minWidth: 1600 },
        { kind: "image", key: "image_mobile", label: "Foto para celular (opcional, vertical)", minWidth: 1080, optional: true },
        { kind: "text", key: "offer", label: "Antetítulo", max: 120 },
        { kind: "text", key: "title", label: "Título (primera línea)", max: 60 },
        { kind: "text", key: "title_em", label: "Título (segunda línea, en dorado)", max: 60 },
        { kind: "text", key: "lead", label: "Bajada", max: 280, rows: 2 },
        ...optionalCtaFields,
      ],
      blank: () => ({ image: { src: "", alt: "", focal: "" }, image_mobile: { src: "", alt: "", focal: "" }, offer: "", title: "Nueva diapositiva", title_em: "", lead: "", cta_label: "Ver colección", cta_href: "/coleccion" }),
    },
  ],
  category_tiles: [
    ...titleFields(),
    { kind: "link", key: "link", label: "Enlace de la sección" },
    { kind: "collections", key: "collections", label: "Colecciones que se muestran", hint: "Sin marcar = todas las visibles, en su orden. La foto, etiqueta y texto de cada tarjeta se editan en Colecciones." },
  ],
  product_row: [
    ...titleFields(),
    { kind: "select", key: "source", label: "Productos", options: opts(PRODUCT_SOURCES, PRODUCT_SOURCE_LABEL) },
    { kind: "collections", key: "collection_slug", label: "Colección (si eliges “Una colección”)" },
    { kind: "select", key: "limit", label: "Cantidad", numeric: true, options: [4, 8, 12].map((n) => ({ value: String(n), label: `${n} productos` })) },
    { kind: "link", key: "link", label: "Botón “ver más”", fallback: true, tokens: true },
    { kind: "text", key: "anchor", label: "Ancla (opcional, para enlazar #ancla)", max: 40 },
  ],
  banner: [
    { kind: "select", key: "layout", label: "Diseño", options: opts(BANNER_LAYOUTS, BANNER_LAYOUT_LABEL), hint: "“Imagen con el texto ya incluido”: el título no se pinta (lo leen Google y lectores de pantalla) y el botón va abajo a la derecha (celular: abajo al centro)." },
    { kind: "image", key: "image", label: "Foto", minWidth: 1600 },
    { kind: "image", key: "image_mobile", label: "Foto para celular (opcional, vertical)", minWidth: 1080, optional: true },
    ...titleFields(),
    { kind: "text", key: "text", label: "Texto", max: 240, rows: 3 },
    { kind: "link", key: "cta", label: "Botón" },
    {
      kind: "group",
      key: "side",
      label: "Segunda tarjeta (solo diseño “Dos tarjetas”)",
      fields: [
        { kind: "image", key: "image", label: "Foto", minWidth: 1000, optional: true },
        ...titleFields(),
        { kind: "text", key: "text", label: "Texto", max: 240, rows: 2 },
        ...optionalCtaFields,
      ],
    },
  ],
  benefits: [
    {
      kind: "list",
      key: "items",
      label: "Beneficios",
      item: "Beneficio",
      max: 6,
      fields: [
        { kind: "select", key: "icon", label: "Ícono", options: opts(BENEFIT_ICONS, BENEFIT_ICON_LABEL) },
        { kind: "text", key: "title", label: "Título", max: 60, tokens: true },
        { kind: "text", key: "text", label: "Texto", max: 140, tokens: true },
        { kind: "href", key: "href", label: "Enlace (opcional)", optional: true },
      ],
      blank: () => ({ icon: "chat", title: "Nuevo beneficio", text: "", href: "" }),
    },
  ],
  editorial: [
    ...titleFields(),
    { kind: "link", key: "link", label: "Enlace “todos los artículos”" },
    {
      kind: "list",
      key: "items",
      label: "Artículos",
      item: "Artículo",
      max: 8,
      fields: [
        { kind: "imageSrc", key: "img", label: "Foto" },
        { kind: "text", key: "title", label: "Título", max: 120 },
        { kind: "href", key: "href", label: "Enlace" },
        { kind: "text", key: "category", label: "Categoría", max: 40 },
        { kind: "date", key: "date", label: "Fecha" },
      ],
      blank: () => ({ title: "Nuevo artículo", href: "/", img: "/assets/web/blog-proteger-ojos.jpg", category: "", date: new Date().toISOString().slice(0, 10) }),
    },
  ],
  faq: [
    ...titleFields(),
    { kind: "link", key: "link", label: "Enlace" },
    { kind: "select", key: "placement", label: "Preguntas que muestra", options: opts(FAQ_PLACEMENTS, FAQ_PLACEMENT_LABEL), hint: "Las preguntas se editan en la pestaña Preguntas frecuentes." },
  ],
  instagram: [
    { kind: "text", key: "title", label: "Título", max: 60 },
    { kind: "link", key: "link", label: "Enlace" },
    { kind: "text", key: "follow_label", label: "Texto del botón “seguir”", max: 60, hint: "Lleva al Instagram de Marca y contacto." },
    { kind: "list", key: "images", label: "Fotos", item: "Foto", max: 12, fields: [{ kind: "image", key: "", label: "Foto" }], blank: () => ({ src: "", alt: "", focal: "" }) },
  ],
  text: [
    ...titleFields(),
    { kind: "text", key: "body", label: "Texto", max: 4000, rows: 8, tokens: true, rich: true },
  ],
  prose: [
    { kind: "text", key: "eyebrow", label: "Antetítulo (texto chico sobre el título)", max: 60, tokens: true },
    { kind: "text", key: "title", label: "Título", max: 80 },
    { kind: "text", key: "title_em", label: "Título (parte destacada, en dorado)", max: 80 },
    { kind: "text", key: "body", label: "Texto", max: 12000, rows: 16, tokens: true, rich: true },
    { kind: "image", key: "image", label: "Foto al costado (opcional)", minWidth: 1200, optional: true },
  ],
  social_reels: [
    ...titleFields(),
    { kind: "text", key: "subtitle", label: "Bajada", max: 160, rows: 2 },
    { kind: "select", key: "source", label: "Qué reels se muestran", options: opts(REELS_SOURCES, REELS_SOURCE_LABEL), hint: "Solo aparecen reels publicados y con un producto vinculado en Marketing → Contenido social." },
    { kind: "select", key: "limit", label: "Cantidad", numeric: true, options: [4, 6, 8, 12].map((n) => ({ value: String(n), label: `${n} reels` })) },
  ],
};
