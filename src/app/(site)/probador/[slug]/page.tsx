import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getProduct } from "@/features/catalog/queries";
import { SafeImage } from "@/features/catalog/ui/safe-image";
import { AddToCart } from "@/features/cart/ui/add-to-cart";
import { LiveTryOn } from "@/features/tryon/live/ui/live-tryon";
import { liveModelFor } from "@/features/tryon/live/models";
import { listTryOnProducts, modelUrlFor } from "@/features/tryon/queries";
import { formatCLP } from "@/lib/format";

const slugOk = (s: string) => /^[a-z0-9][a-z0-9-]{1,95}$/.test(s);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = slugOk(slug) ? await getProduct(slug) : null;
  if (!p) return { title: "Probador virtual" };
  return { title: `Probar ${p.name}`, description: `Mira cómo te quedan los ${p.name} con la cámara, en vivo.`, alternates: { canonical: `/probador/${p.slug}` } };
}

export default async function TryOnProductPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  if (!slugOk(slug)) notFound();
  const p = await getProduct(slug);
  if (!p) notFound();
  const [url, all] = await Promise.all([modelUrlFor(p.sku), listTryOnProducts()]);
  const model = liveModelFor(p, url);
  // Sin modelo 3D no hay probador: la ficha normal es el mejor destino.
  if (!model) notFound();
  // Otros lentes del mismo tipo para cambiar sin salir del probador.
  const others = all.filter((o) => o.kind === p.kind).slice(0, 24);

  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container">
          <nav className="crumbs" aria-label="Ruta"><Link href="/probador">Probador</Link><span>/</span><span>{p.name}</span></nav>
          <div className="tryon-page__grid">
            <LiveTryOn key={p.id} models={[model]} calibrable={sp.calibrar === "1"} />
            <aside className="tryon-page__aside">
              <div className="tryon-page__thumb">
                {p.image_url ? <SafeImage src={p.image_url} alt={p.name} width={160} height={160} /> : null}
                <div>
                  <p className="product__kicker">{p.sku}{p.color_label ? ` · ${p.color_label}` : ""}</p>
                  <h1 className="h3">{p.name}</h1>
                  <p className="product__price"><span>{formatCLP(p.price_clp)}</span>{p.compare_price_clp ? <s>{formatCLP(p.compare_price_clp)}</s> : null}</p>
                </div>
              </div>
              <AddToCart product={p} />
              <a href={`/lentes/${p.slug}`} className="link-underline tryon-page__more">Ver ficha completa</a>
              {others.length > 1 ? (
                <div>
                  <p className="field-label">Probar otro modelo</p>
                  <div className="tryon-page__others">
                    {others.map((o) => (
                      <a key={o.id} href={`/probador/${o.slug}`} title={o.name} aria-label={o.name} aria-current={o.id === p.id ? "page" : undefined}>
                        {o.image_url ? <SafeImage src={o.image_url} alt="" width={144} height={144} /> : <span className="img-ph" aria-hidden="true" />}
                      </a>
                    ))}
                  </div>
                </div>
              ) : null}
              <p className="tryon-page__legal">La simulación es referencial: el calce real puede variar.</p>
            </aside>
          </div>
        </div>
      </section>
    </main>
  );
}
