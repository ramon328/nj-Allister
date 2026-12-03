import type { ReactNode } from "react";
import { Benefits, Categories, Editorial, Faq, Hero, Instagram, ProductRow, SeasonBanner, TextSection } from "./components/Sections";
import { ProseSection } from "./components/prose-section";
import type { ProductCard as Card } from "@/features/catalog/queries";
import type { CollectionView } from "@/lib/supabase/database.types";
import { SECTION_LABEL, type Faq as FaqItem, type Section, type SiteSettings } from "@/features/cms/schemas";
import type { TokenVars } from "@/features/cms/tokens";
import { SocialReelsSection } from "@/features/social/ui/social-reels-section";
import type { Reel } from "@/features/social/shared";

export type HomeContext = {
  vars: TokenVars;
  site: SiteSettings;
  collections: CollectionView[];
  /** Productos de cada fila, por id de sección. */
  rows: Record<string, Card[]>;
  faqs: FaqItem[];
  /** Reels de cada sección social_reels, por id de sección. */
  reels?: Record<string, Reel[]>;
};

/** Ancla estable de una fila de productos: la elegida en el CMS o una derivada del id. */
export const rowAnchor = (s: Extract<Section, { type: "product_row" }>) => s.data.anchor || `fila-${s.id.slice(0, 8)}`;

/** Registro tipo → componente existente. Agregar un tipo = schema en cms/schemas.ts + una línea aquí. */
function renderSection(s: Section, ctx: HomeContext, lead = false, preview = false): ReactNode {
  switch (s.type) {
    case "hero":
      return <Hero key={s.id} data={s.data} vars={ctx.vars} />;
    case "category_tiles":
      return <Categories key={s.id} data={s.data} collections={ctx.collections} />;
    case "product_row":
      return <ProductRow key={s.id} id={rowAnchor(s)} data={s.data} vars={ctx.vars} products={ctx.rows[s.id] ?? []} />;
    case "banner":
      return <SeasonBanner key={s.id} id={`banner-${s.id.slice(0, 8)}`} data={s.data} lead={lead} />;
    case "benefits":
      return <Benefits key={s.id} data={s.data} vars={ctx.vars} />;
    case "editorial":
      return <Editorial key={s.id} data={s.data} />;
    case "faq":
      return <Faq key={s.id} data={s.data} faqs={ctx.faqs} vars={ctx.vars} />;
    case "instagram":
      return <Instagram key={s.id} data={s.data} instagramUrl={ctx.site.socials.instagram} />;
    case "text":
      return <TextSection key={s.id} id={`texto-${s.id.slice(0, 8)}`} data={s.data} vars={ctx.vars} />;
    case "prose":
      return <ProseSection key={s.id} id={`pagina-${s.id.slice(0, 8)}`} data={s.data} vars={ctx.vars} lead={lead} />;
    case "social_reels":
      return <SocialReelsSection key={s.id} id={`reels-${s.id.slice(0, 8)}`} data={s.data} reels={ctx.reels?.[s.id] ?? []} preview={preview} />;
  }
}

/**
 * En la vista previa del editor cada sección va envuelta (display: contents, no cambia el layout)
 * para que el puente de vista previa la resalte y la seleccione al hacer clic.
 */
function render(s: Section, ctx: HomeContext, preview: boolean, lead = false): ReactNode {
  const node = renderSection(s, ctx, lead, preview);
  if (!preview) return node;
  return <div key={s.id} className="cms-target" data-cms-section={s.id} data-cms-label={SECTION_LABEL[s.type]}>{node}</div>;
}

/**
 * Cuántas secciones van antes de .page (la página las cubre al hacer scroll): el hero y, si lo
 * preceden, banners "poster" de campaña (como en la tienda original: 2x1 arriba y el carrusel debajo).
 * Sin hero al final de ese tramo no hay cabecera: todo va dentro de .page.
 */
function leadCount(sections: Section[]): number {
  let i = 0;
  for (const s of sections) {
    if (s.type === "hero") return i + 1;
    if (s.type !== "banner" || s.data.layout !== "poster") break;
    i++;
  }
  return 0;
}

/**
 * Página armada desde el CMS: secciones en el orden y con la visibilidad que define el editor.
 * `home`: el hero va fuera de .page (la página lo cubre al hacer scroll), solo si encabeza la portada.
 * `inner`: páginas de contenido (Nosotros, Envíos…); la primera sección lleva el <h1>.
 */
export function Home({ sections, ctx, variant = "home", preview = false }: { sections: Section[]; ctx: HomeContext; variant?: "home" | "inner"; preview?: boolean }) {
  if (variant === "inner") {
    return <main id="contenido" className="page page--inner">{sections.map((s, i) => render(s, ctx, preview, i === 0))}</main>;
  }
  const n = leadCount(sections);
  return (
    <main id="contenido">
      {sections.slice(0, n).map((s, i) => render(s, ctx, preview, i === 0))}
      <div className="page">{sections.slice(n).map((s) => render(s, ctx, preview))}</div>
    </main>
  );
}
