import type { Metadata } from "next";
import Image from "next/image";
import { lookbookRowA, lookbookRowB } from "@/features/site/data";
import { getSiteSettings } from "@/features/cms/queries";

export const metadata: Metadata = { title: "Lookbook", description: "Lookbook de Allister Eyewear: inspiración y estilos con nuestros anteojos de sol y ópticos.", alternates: { canonical: "/lookbook" } };

const extra = [
  { src: "/assets/web/hero-sol-sin-reflejos.jpg", alt: "Hombre con sombrero y anteojos espejados", w: 2500, h: 1933 },
  { src: "/assets/web/banner-mujer-rubia-terraza.jpg", alt: "Mujer con anteojos de sol en una terraza", w: 2500, h: 1667 },
  { src: "/assets/web/banner-hombre-jeep.jpg", alt: "Pareja con anteojos de sol junto a un muro", w: 2560, h: 1707 },
  { src: "/assets/web/hero-filtro-azul.jpg", alt: "Pareja leyendo con anteojos de filtro azul", w: 2560, h: 1707 },
  { src: "/assets/web/banner-luxe-ryder-mujer.jpg", alt: "Mujer con anteojos Ryder espejados", w: 2000, h: 1429 },
  { src: "/assets/web/banner-ofertas-hombre-sombrero.jpg", alt: "Hombre con sombrero frente a máquinas de chicles", w: 2000, h: 1607 },
];

export default async function LookbookPage() {
  const { socials } = await getSiteSettings();
  // Medidas reales de cada foto: el navegador reserva el alto justo y la grilla no salta al cargar.
  const all = [...extra, ...[...lookbookRowA, ...lookbookRowB].map((i) => ({ ...i, w: 2000, h: 2000 }))];
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container">
          <div className="section__head"><p className="eyebrow" data-reveal><span className="eyebrow__dot" />Lookbook</p><h1 className="h2" data-split>Así se ven <em>en la calle.</em></h1><span data-reveal><a href={socials.instagram} className="link-underline">{socials.instagram_handle || "Instagram"}</a></span></div>
          <div className="masonry" data-reveal-group>
            {all.map((i, n) => (
              <figure key={i.src} className={`masonry__item ${n % 5 === 0 ? "is-wide" : ""}`}><Image src={i.src} alt={i.alt} width={i.w} height={i.h} sizes="(max-width: 768px) 50vw, 33vw" loading={n < 3 ? "eager" : "lazy"} fetchPriority={n === 0 ? "high" : undefined} /></figure>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
