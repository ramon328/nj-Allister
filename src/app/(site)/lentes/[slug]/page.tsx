import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getProduct, getSettings, productLensInfo, relatedProducts, siblingProducts } from "@/features/catalog/queries";
import { Gallery } from "@/features/catalog/ui/gallery";
import { SafeImage } from "@/features/catalog/ui/safe-image";
import { ProductCard } from "@/features/catalog/ui/product-card";
import { AddToCart } from "@/features/cart/ui/add-to-cart";
import { FavoriteButton } from "@/features/account/ui/favorite-button";
import { formatCLP, pctOff } from "@/lib/format";
import { getSiteSettings } from "@/features/cms/queries";
import { whatsappUrl } from "@/features/cms/tokens";
import { modelUrlFor } from "@/features/tryon/queries";
import { TryOnLink } from "@/features/tryon/ui/try-on-link";
import { JsonLd } from "@/features/seo/json-ld";
import { TrackViewContent } from "@/features/channels/ui/track-events";
import { breadcrumbLd, productLd } from "@/features/seo/schema";
import { BRAND, DEFAULT_OG_IMAGE, plainText, productTitle, truncate } from "@/features/seo/constants";

const KIND: Record<string, string> = { sol: "Anteojos de sol", optico: "Anteojos ópticos", lectura: "Anteojos de lectura" };

/**
 * Las descripciones vienen de Shopify como texto plano: viñetas "•", líneas de "____", espacios dobles.
 * Se agrupan las viñetas en una lista, la línea de guiones pasa a separador y un título corto
 * seguido de viñetas se marca como subtítulo.
 */
function renderDescription(text: string): ReactNode[] {
  const blocks = text.split(/\n{2,}/).map((b) => b.replace(/[ \t\u00a0]+/g, " ").trim()).filter(Boolean);
  const isBullet = (b: string) => /^[•·\-–]\s/.test(b);
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push(<ul key={`l${out.length}`} className="product__list">{list.map((li, n) => <li key={n}>{li}</li>)}</ul>);
    list = [];
  };
  blocks.forEach((b, n) => {
    if (isBullet(b)) { list.push(b.replace(/^[•·\-–]\s*/, "")); return; }
    flush();
    if (/^[_\-–—=\s]{6,}$/.test(b)) { out.push(<hr key={`r${n}`} className="product__rule" />); return; }
    const next = blocks[n + 1];
    if (b.length <= 60 && !/[.:;!?]$/.test(b) && next && isBullet(next)) { out.push(<h2 key={`h${n}`} className="product__subhead">{b}</h2>); return; }
    out.push(<p key={`p${n}`}>{b}</p>);
  });
  flush();
  return out;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = await getProduct((await params).slug);
  if (!p) return { title: "Producto no encontrado", robots: { index: false } };
  const title = `${productTitle(p)} | ${BRAND}`;
  const description = truncate(plainText(p.description) || `${KIND[p.kind]} ${p.name}. Envío a todo Chile.`, 155);
  const canonical = `/lentes/${p.slug}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    openGraph: { type: "website", locale: "es_CL", siteName: BRAND, url: canonical, title, description, images: p.image_url ? [{ url: p.image_url, alt: p.name }] : [DEFAULT_OG_IMAGE] },
  };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await getProduct(slug);
  if (!p) notFound();
  const [siblings, related, settings, model3d, site, lensInfo] = await Promise.all([siblingProducts(p), relatedProducts(p), getSettings(), modelUrlFor(p.sku), getSiteSettings(), productLensInfo(p)]);
  const images = [p.image_url, ...p.gallery_images].filter((u): u is string => Boolean(u));
  const off = pctOff(p.price_clp, p.compare_price_clp);
  const wa = `${whatsappUrl(site.contact)}?text=${encodeURIComponent(`Hola, me interesa ${p.name} (${p.sku})`)}`;
  const jsonLd = [
    productLd(p, images, settings, site),
    breadcrumbLd([{ name: "Inicio", path: "/" }, { name: "Catálogo", path: "/coleccion" }, { name: KIND[p.kind], path: `/coleccion?tipo=${p.kind}` }, { name: p.name, path: `/lentes/${p.slug}` }]),
  ];
  return (
    <main id="contenido" className="page page--inner">
      <JsonLd data={jsonLd} />
      <section className="section section--top product">
        <div className="container product__grid">
          <div className="product__gallery"><Gallery images={images} name={p.name} /></div>
          <div className="product__info">
            <nav className="crumbs" aria-label="Ruta"><a href="/coleccion">Catálogo</a><span>/</span><a href={`/coleccion?tipo=${p.kind}`}>{KIND[p.kind]}</a></nav>
            <h1 className="h2" data-split>{p.name}</h1>
            <p className="product__kicker" data-reveal>{p.sku}{p.color_label ? ` · ${p.color_label}` : ""}</p>
            <p className="product__price" data-reveal data-delay="0.1">
              <span>{formatCLP(p.price_clp)}</span>
              {p.compare_price_clp ? <><s>{formatCLP(p.compare_price_clp)}</s><em>−{off}%</em></> : null}
            </p>
            {siblings.length > 0 ? (
              <div className="product__colors" data-reveal data-delay="0.15">
                <p className="field-label">Otros colores</p>
                <div className="swatches">
                  <span className="swatch is-on" title={p.color_label ?? p.name}>{p.image_url ? <SafeImage src={p.image_url} alt="" width={64} height={64} /> : null}</span>
                  {siblings.map((s) => (
                    <a key={s.id} href={`/lentes/${s.slug}`} className="swatch" title={s.color_label ?? s.name} aria-label={`Color ${s.color_label ?? s.name}`}>{s.image_url ? <SafeImage src={s.image_url} alt={s.color_label ?? s.name} width={64} height={64} /> : null}</a>
                  ))}
                </div>
              </div>
            ) : null}
            <div data-reveal data-delay="0.2"><AddToCart product={p} lensInfo={lensInfo} aside={<FavoriteButton key="fav" productId={p.id} productName={p.name} variant="inline" />} /></div>
            {model3d ? <div data-reveal data-delay="0.25"><TryOnLink href={`/probador/${p.slug}`} glb={model3d}>Pruébatelos en vivo</TryOnLink></div> : null}
            <ul className="product__perks" data-reveal-group>
              {p.features.map((f) => <li key={f}>{f}</li>)}
              <li>{site.policies.warranty_years} años de garantía</li>
              <li>Estuche y paño incluidos</li>
              <li>Envío gratis desde {formatCLP(settings.free_shipping_min_clp)}</li>
            </ul>
            {p.description ? <div className="product__desc" data-reveal>{renderDescription(p.description)}</div> : null}
            <a href={wa} className="link-underline product__wa" target="_blank" rel="noopener">¿Dudas? Escríbenos por WhatsApp</a>
          </div>
        </div>
      </section>
      {related.length > 0 ? (
        <section className="section">
          <div className="container">
            <div className="section__head">
              <p className="eyebrow" data-reveal><span className="eyebrow__dot" />También te puede gustar</p>
              <h2 className="h2" data-split>Más <em>{KIND[p.kind].toLowerCase().replace("anteojos ", "")}.</em></h2>
            </div>
            <div className="pgrid" data-reveal-group>{related.map((r) => <ProductCard key={r.id} p={r} />)}</div>
          </div>
        </section>
      ) : null}
      <TrackViewContent productId={p.id} sku={p.sku} name={p.name} price={p.price_clp} />
    </main>
  );
}
