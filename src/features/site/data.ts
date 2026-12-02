export const SHOP = "https://allister-eyewear.com";

/* Respaldos locales del sitio. El contenido editable (portada, menús, footer, contacto, FAQ, SEO)
   vive en el CMS: src/features/cms (seed en defaults.ts, edición en /admin/contenido). */

export const announcements = [
  "Envío gratis por compras sobre $39.900",
  "2x1 en anteojos de lectura magnéticos",
  "40% OFF Colección Generación-A",
  "20% dcto en Filtro Azul, automático en el carro",
];

export type Collection = {
  id: "luxe" | "gen" | "azul" | "lectura" | "oferta";
  href: string;
  img: string;
  alt: string;
  badge: string;
  badgeAccent?: boolean;
  kicker: string;
  title: string;
  text?: string;
};

export const collections: Collection[] = [
  {
    id: "luxe",
    href: "/coleccion?c=luxe",
    img: "/assets/web/luxe.jpg",
    alt: "Pareja con anteojos de sol negros Allister, colección LUXE",
    badge: "Envío gratis",
    kicker: "Sol · 112 modelos",
    title: "LUXE",
    text: "Descubre el mundo sin reflejos. Lentes polarizados, marcos de acetato y detalles metálicos.",
  },
  {
    id: "gen",
    href: "/coleccion?c=generacion-a",
    img: "/assets/web/hero-sol-sin-reflejos.jpg",
    alt: "Hombre con sombrero y anteojos de sol espejados naranja, colección Generación-A",
    badge: "40% OFF",
    badgeAccent: true,
    kicker: "Sol · 31 modelos",
    title: "Generación-A",
    text: "Estilos atrevidos y colores vibrantes que inspiran libertad.",
  },
  {
    id: "azul",
    href: "/coleccion?c=filtro-azul",
    img: "/assets/web/hero-filtro-azul.jpg",
    alt: "Pareja leyendo un libro con anteojos de filtro azul",
    badge: "20% OFF",
    badgeAccent: true,
    kicker: "Óptico · 103 modelos",
    title: "Filtro Azul",
    text: "Lentes orgánicos con filtro azul, antirreflejo y UV. Descuento automático en el carro.",
  },
  {
    id: "lectura",
    href: "/coleccion?c=lectura",
    img: "/assets/web/hero-lectura.jpg",
    alt: "Hombre leyendo con anteojos de lectura magnéticos",
    badge: "2x1",
    badgeAccent: true,
    kicker: "Lectura · Magnéticos",
    title: "Lectura",
    text: "Lentes orgánicos con protección UV. Cierre magnético al cuello.",
  },
  {
    id: "oferta",
    href: "/coleccion?c=oferta",
    img: "/assets/web/banner-ofertas-hombre-sombrero.jpg",
    alt: "Hombre con sombrero y anteojos espejados frente a máquinas de chicles amarillas",
    badge: "Hasta 50%",
    kicker: "Ofertas · 40 modelos",
    title: "Descuentos hasta 50% en todas las colecciones",
  },
];

export const lookbookRowA = [
  { src: "/assets/web/ig-01.jpg", alt: "Hombre con anteojos ópticos negros" },
  { src: "/assets/web/ig-02.jpg", alt: "Mujer con anteojos carey y cuello alto" },
  { src: "/assets/web/ig-03.jpg", alt: "Mujer pelirroja con anteojos carey" },
  { src: "/assets/web/ig-05.jpg", alt: "Mujer con anteojos negros en biblioteca" },
  { src: "/assets/web/ig-06.jpg", alt: "Hombre con anteojos filtro azul en oficina" },
  { src: "/assets/web/ig-07.jpg", alt: "Hombre pelirrojo con anteojos redondos" },
];

export const lookbookRowB = [
  { src: "/assets/web/ig-08.jpg", alt: "Mujer rubia con anteojos de sol negros" },
  { src: "/assets/web/ig-09.jpg", alt: "Hombre con anteojos de sol frente al mar" },
  { src: "/assets/web/ig-10.jpg", alt: "Mujer con anteojos de sol mirando al cielo" },
  { src: "/assets/web/ig-11.jpg", alt: "Hombre en velero con anteojos de sol" },
  { src: "/assets/web/ig-12.jpg", alt: "Mujer con anteojos de sol y helado" },
  { src: "/assets/web/ig-04.jpg", alt: "Mujer con anteojos ópticos translúcidos" },
];
