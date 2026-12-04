import type { Metadata } from "next";
import { Filters, buildHref } from "@/features/catalog/ui/filters";
import { ProductCard } from "@/features/catalog/ui/product-card";
import { productIdsWithReels } from "@/features/social/queries";
import { SiteImg } from "@/features/site/components/site-img";
import { PAGE_SIZE, getCollection, listCollections, listProducts, type CatalogFilters } from "@/features/catalog/queries";
import { JsonLd } from "@/features/seo/json-ld";
import { breadcrumbLd } from "@/features/seo/schema";
import { BRAND, DEFAULT_OG_IMAGE, KIND_LABEL } from "@/features/seo/constants";
import type { ProductKind } from "@/lib/supabase/database.types";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const DEFAULT_DESCRIPTION = "Anteojos de sol polarizados, ópticos con filtro azul y lectura magnéticos. Envío a todo Chile.";
const KIND_DESCRIPTION: Record<ProductKind, string> = {
  sol: "Anteojos de sol polarizados con protección UV400. Envío a todo Chile.",
  optico: "Anteojos ópticos con filtro azul para pantallas y uso diario. Envío a todo Chile.",
  lectura: "Anteojos de lectura magnéticos con protección UV. Envío a todo Chile.",
};
const isKind = (k: string): k is ProductKind => k in KIND_LABEL;

/**
 * La URL canónica es la colección o el tipo sin orden, página ni búsqueda:
 * `/coleccion?c=luxe&orden=precio-asc&p=2` → `/coleccion?c=luxe`. Las búsquedas (?q=) no se indexan.
 */
export async function generateMetadata({ searchParams }: { searchParams: Promise<SP> }): Promise<Metadata> {
  const sp = await searchParams;
  const slug = one(sp.c);
  const kind = one(sp.tipo);
  const searching = Boolean(one(sp.q));
  const current = slug ? await getCollection(slug) : null;
  let title = "Colección";
  let description = DEFAULT_DESCRIPTION;
  let canonical = "/coleccion";
  if (current?.active) {
    title = current.seo_title ?? current.name;
    description = current.seo_description ?? current.description ?? current.tagline ?? `${current.name}: anteojos Allister. ${DEFAULT_DESCRIPTION}`;
    canonical = `/coleccion?c=${encodeURIComponent(current.slug)}`;
  } else if (!slug && isKind(kind)) {
    title = KIND_LABEL[kind];
    description = KIND_DESCRIPTION[kind];
    canonical = `/coleccion?tipo=${kind}`;
  }
  return {
    title: current?.active && current.seo_title ? { absolute: current.seo_title } : title,
    description,
    alternates: { canonical },
    openGraph: { type: "website", locale: "es_CL", siteName: BRAND, url: canonical, title: current?.seo_title ?? `${title} · ${BRAND}`, description, images: [current?.banner_url ?? current?.image_url ?? DEFAULT_OG_IMAGE] },
    ...(searching ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function CollectionPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const f: CatalogFilters = {
    q: one(sp.q).slice(0, 60) || undefined,
    collection: one(sp.c) || undefined,
    kind: one(sp.tipo) || undefined,
    sort: (["nuevo", "precio-asc", "precio-desc", "oferta"].includes(one(sp.orden)) ? one(sp.orden) : undefined) as CatalogFilters["sort"],
    page: Math.max(1, Number(one(sp.p)) || 1),
  };
  const [collections, { items, total }, current, withReels] = await Promise.all([listCollections(), listProducts(f), f.collection ? getCollection(f.collection) : Promise.resolve(null), productIdsWithReels()]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const crumbs = [{ name: "Inicio", path: "/" }, { name: "Catálogo", path: "/coleccion" }];
  if (current) crumbs.push({ name: current.name, path: `/coleccion?c=${encodeURIComponent(current.slug)}` });
  else if (f.kind && isKind(f.kind)) crumbs.push({ name: KIND_LABEL[f.kind], path: `/coleccion?tipo=${f.kind}` });
  return (
    <main id="contenido" className="page page--inner">
      <JsonLd data={breadcrumbLd(crumbs)} />
      <section className="section section--top">
        <div className="container">
          <div className="section__head">
            <p className="eyebrow" data-reveal><span className="eyebrow__dot" />{current ? "Colección" : "Catálogo"}</p>
            <h1 className="h2" data-split>{current ? current.name : f.q ? <>Resultados para <em>“{f.q}”</em></> : <>Todos los <em>modelos.</em></>}</h1>
            {current?.intro || current?.description ? <p className={`section__sub ${current.intro ? "section__sub--wide" : ""}`} data-reveal>{current.intro ?? current.description}</p> : null}
          </div>
          {current?.banner_url ? (
            <figure className="collection__banner" data-reveal>
              <SiteImg src={current.banner_url} alt={`Colección ${current.name}`} sizes="(max-width: 1440px) 100vw, 1440px" width={1600} height={900} eager />
            </figure>
          ) : null}
          <Filters f={f} collections={collections} total={total} />
          {items.length === 0 ? (
            <div className="empty">
              <h2 className="h3">{f.q ? <>Nada para “{f.q}”.</> : "Ningún modelo con estos filtros."}</h2>
              <p className="muted">{f.q ? "Prueba con otra palabra o revisa cómo se escribe. También puedes partir por una colección:" : "Quita algún filtro o parte por una colección:"}</p>
              {collections.length > 0 ? (
                <nav className="chips empty__chips" aria-label="Colecciones sugeridas">
                  {collections.map((c) => <a key={c.slug} href={`/coleccion?c=${c.slug}`} className="chip">{c.name}</a>)}
                </nav>
              ) : null}
              <a href="/coleccion" className="link-underline">Ver todo el catálogo</a>
            </div>
          ) : (
            <div className="pgrid">
              {items.map((p, i) => <ProductCard key={p.id} p={p} priority={i < 4} reel={withReels.has(p.id)} />)}
            </div>
          )}
          {pages > 1 ? (
            <nav className="pager" aria-label="Páginas">
              {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                <a key={n} href={buildHref(f, { p: n > 1 ? String(n) : "" })} className={`chip chip--sm ${n === f.page ? "is-on" : ""}`} aria-current={n === f.page ? "page" : undefined}>{n}</a>
              ))}
            </nav>
          ) : null}
        </div>
      </section>
    </main>
  );
}
