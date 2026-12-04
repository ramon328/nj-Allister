import type { Metadata } from "next";
import { ProductCard } from "@/features/catalog/ui/product-card";
import { listTryOnProducts } from "@/features/tryon/queries";

export const metadata: Metadata = {
  title: "Probador virtual",
  description: "Pruébate los anteojos Allister en vivo con la cámara de tu celular o computador. El video no sale de tu equipo.",
  alternates: { canonical: "/probador" },
};

const KIND = [
  { id: "sol", label: "Sol" },
  { id: "optico", label: "Ópticos" },
  { id: "lectura", label: "Lectura" },
] as const;

export default async function TryOnIndexPage() {
  const products = await listTryOnProducts();
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container">
          <div className="section__head">
            <p className="eyebrow" data-reveal><span className="eyebrow__dot" />Probador virtual</p>
            <h1 className="h2" data-split>Pruébatelos <em>en vivo.</em></h1>
            <p className="section__sub" data-reveal>Elige un modelo, enciende la cámara y míralos puestos en tu cara. Todo pasa en tu equipo: no grabamos ni guardamos nada.</p>
          </div>
          {products.length === 0 ? (
            <div className="empty"><p>Estamos preparando los modelos 3D. Vuelve pronto.</p><a href="/coleccion" className="link-underline">Ver el catálogo</a></div>
          ) : (
            KIND.map((k) => {
              const items = products.filter((p) => p.kind === k.id);
              if (items.length === 0) return null;
              return (
                <div key={k.id} className="tryon-index__group">
                  <h2 className="h3">{k.label} <small>{items.length}</small></h2>
                  {/* Cada tarjeta lleva al probador del lente, no a la ficha. */}
                  <div className="pgrid">
                    {items.map((p, i) => <ProductCard key={p.id} p={p} priority={i < 4} href={`/probador/${p.slug}`} />)}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </main>
  );
}
