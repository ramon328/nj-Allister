import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { lookbook } from "@/features/site/lookbook";
import { getSiteSettings } from "@/features/cms/queries";

export const metadata: Metadata = { title: "Lookbook", description: "Lookbook de Allister Eyewear: así se ven puestos nuestros anteojos de sol y ópticos. Toca una foto para ver el modelo.", alternates: { canonical: "/lookbook" } };

export default async function LookbookPage() {
  const { socials } = await getSiteSettings();
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container">
          <div className="section__head">
            <p className="eyebrow" data-reveal><span className="eyebrow__dot" />Lookbook</p>
            <h1 className="h2" data-split>Así se ven <em>puestos.</em></h1>
            <p className="muted" data-reveal>Toca una foto para ver el modelo. {socials.instagram ? <a href={socials.instagram} className="link-underline">{socials.instagram_handle || "Instagram"}</a> : null}</p>
          </div>
          <div className="masonry" data-reveal-group>
            {lookbook.map((p, n) => {
              const img = <Image src={p.src} alt={p.name ? `Anteojos ${p.name} puestos` : "Anteojos Allister puestos"} width={p.w} height={p.h} sizes="(max-width: 768px) 50vw, 33vw" loading={n < 3 ? "eager" : "lazy"} fetchPriority={n === 0 ? "high" : undefined} />;
              return (
                <figure key={p.src} className="masonry__item lookbook__item">
                  {p.slug ? (
                    <Link href={`/lentes/${p.slug}`} className="lookbook__link">
                      {img}
                      <figcaption className="lookbook__cap"><span>{p.name}</span><span aria-hidden="true">Ver modelo →</span></figcaption>
                    </Link>
                  ) : (
                    img
                  )}
                </figure>
              );
            })}
          </div>
        </div>
      </section>
    </main>
  );
}
