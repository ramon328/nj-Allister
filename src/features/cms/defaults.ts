import type { Faq, MenuKey, Menus, Section, SectionDataMap, SectionType, SiteSettings } from "./schemas";

/* Contenido inicial del sitio (lo que estaba escrito en el código). Es a la vez:
   - el seed de supabase/migrations/0008_site_cms.sql (generado desde este archivo), y
   - el respaldo si la base de datos no responde: el sitio se ve igual que antes.
   Solo imports de tipos: el generador del seed lo ejecuta con Node directamente. */

const SHOP = "https://allister-eyewear.com";

export const DEFAULT_SETTINGS: SiteSettings = {
  brand: {
    name: "Allister Eyewear",
    legal_name: "Allister Eyewear",
    claim: "Calidad que se nota.\nEstilo que perdura.",
    logo_url: "/assets/web/logo.png",
    logo_light_url: "/assets/web/logo-light.png",
    favicon_url: "/assets/img/brand/logo-icon.webp",
  },
  contact: {
    whatsapp: "56950006843",
    phone_display: "",
    hours: "",
    email: "contacto@allister-eyewear.com",
    email_note: "Respondemos dentro de 24 h hábiles",
    address: "Av. Sergio Viera de Mello 4524, Macul, Santiago",
    address_note: "Tienda exclusivamente online.",
    address_detail: "Tienda exclusivamente online, sin atención presencial",
  },
  socials: {
    instagram: "https://www.instagram.com/allistereyewear/",
    instagram_handle: "@allistereyewear",
    tiktok: "https://tiktok.com/@allistereyewear",
    facebook: "https://www.facebook.com/allistereyewear",
  },
  policies: {
    warranty_years: 3,
    return_days: 10,
    cutoff_hour: "14:00",
    rm_days: "1 a 3",
    regions_days: "2 a 5",
    payments_title: "Pago seguro",
    payments_text: "Webpay · Mercado Pago · Tarjetas de crédito y débito · Transferencia",
  },
  seo: {
    title_default: "Allister Eyewear — Anteojos de sol polarizados, filtro azul y lectura",
    title_template: "%s · Allister Eyewear",
    description:
      "Allister Eyewear®. Anteojos de sol polarizados con protección UV400, ópticos con filtro azul y lectura magnéticos. Envío gratis a todo Chile. 3 años de garantía.",
    og_image: "/assets/web/og-image-1200x628.jpg",
  },
};

const link = (label: string, href: string, highlight = false) => ({ label, href, highlight });

export const DEFAULT_MENUS: Menus = {
  header: {
    title: "",
    items: [
      link("LUXE", "/coleccion?c=luxe"),
      link("Luxe Antirreflejo", "/coleccion?c=luxe-polarizados-antirreflejo"),
      link("Generación-A", "/coleccion?c=generacion-a"),
      link("Filtro Azul", "/coleccion?c=filtro-azul"),
      link("Lectura", "/coleccion?c=lectura"),
      link("Lookbook", "/lookbook"),
      link("Ofertas", "/coleccion?c=oferta", true),
    ],
  },
  mobile: {
    title: "",
    items: [
      link("Sol · LUXE", "/coleccion?c=luxe"),
      link("Luxe Polarizados con Antirreflejo", "/coleccion?c=luxe-polarizados-antirreflejo"),
      link("Generación-A", "/coleccion?c=generacion-a"),
      link("Filtro Azul", "/coleccion?c=filtro-azul"),
      link("Lectura Magnéticos", "/coleccion?c=lectura"),
      link("Ofertas", "/coleccion?c=oferta"),
      link("Lookbook", "/lookbook"),
      link("Quiénes somos", "/nosotros"),
      link("Blog", `${SHOP}/blogs/news`),
      link("Mi cuenta", "/cuenta"),
      link("Seguir pedido", "/pedido"),
    ],
  },
  footer_1: {
    title: "Categorías",
    items: [
      link("Sol · LUXE", "/coleccion?c=luxe"),
      link("Luxe Polarizados con Antirreflejo", "/coleccion?c=luxe-polarizados-antirreflejo"),
      link("Generación-A", "/coleccion?c=generacion-a"),
      link("Filtro Azul", "/coleccion?c=filtro-azul"),
      link("Lectura Magnéticos", "/coleccion?c=lectura"),
      link("Ofertas", "/coleccion?c=oferta"),
      link("Todo el catálogo", "/coleccion"),
    ],
  },
  footer_2: {
    title: "Información",
    items: [
      link("Quiénes somos", "/nosotros"),
      link("Lookbook", "/lookbook"),
      link("Blog", `${SHOP}/blogs/news`),
      link("Seguir mi pedido", "/pedido"),
      link("Envíos y cambios", "/envios"),
      link("Términos y condiciones", "/terminos#cambios"),
      link("Política de privacidad", "/privacidad"),
    ],
  },
  footer_3: { title: "Contacto", items: [link("Formulario y horarios", "/contacto")] },
};

type SeedSection = { [K in SectionType]: { type: K; data: SectionDataMap[K] } }[SectionType];

const NO_IMG = { src: "", alt: "", focal: "" };
const ig = (n: string, alt: string) => ({ src: `/assets/web/ig-${n}.jpg`, alt, focal: "" });

export const DEFAULT_SECTIONS: SeedSection[] = [
  {
    type: "hero",
    data: {
      offer: "Envío gratis a todo Chile · Protección UV 400",
      title: "Mira el mundo",
      title_em: "sin reflejos.",
      lead: "Anteojos de sol polarizados con protección UV400, ópticos con filtro azul y lectura magnéticos. Diseñados en Chile para el día a día.",
      image: { src: "/assets/web/hero-sol-sin-reflejos.jpg", alt: "Hombre con sombrero y anteojos de sol espejados", focal: "60% 40%" },
      ctas: [
        { label: "Comprar anteojos de sol", href: "/coleccion?c=luxe", variant: "light", fallback_label: "" },
        { label: "Ofertas · {etiqueta_oferta}", href: "/coleccion?c=oferta", variant: "ghost-light", fallback_label: "Ver ofertas" },
      ],
      image_mobile: NO_IMG,
      slides: [],
    },
  },
  {
    type: "category_tiles",
    data: { title: "Encuentra", title_em: "tus anteojos.", link: { label: "Ver todo el catálogo", href: "/coleccion" }, collections: [] },
  },
  {
    type: "product_row",
    data: {
      anchor: "destacados",
      title: "Los favoritos",
      title_em: "de esta temporada.",
      source: "destacados",
      collection_slug: "",
      limit: 8,
      link: { label: "Ver los {total_modelos} modelos", href: "/coleccion", fallback_label: "Ver todo el catálogo" },
    },
  },
  {
    type: "banner",
    data: {
      image: { src: "/assets/web/banner-hombre-jeep.jpg", alt: "Pareja con anteojos de sol Allister caminando junto a un muro de acero", focal: "" },
      title: "Hechos para",
      title_em: "el sol de verdad.",
      text: "Sin reflejos en la ciudad, en el agua ni en el asfalto. Contraste real donde más importa.",
      cta: { label: "Ver anteojos de sol", href: "/coleccion?c=luxe" },
      layout: "overlay",
      image_mobile: NO_IMG,
      side: { image: NO_IMG, title: "", title_em: "", text: "", cta_label: "", cta_href: "" },
    },
  },
  {
    type: "benefits",
    data: {
      items: [
        { icon: "ship", title: "Envío a todo Chile", text: "Gratis a todo Chile.", href: "/envios" },
        { icon: "pay", title: "Pago seguro", text: "Webpay, Mercado Pago, tarjetas y transferencia.", href: "" },
        { icon: "guarantee", title: "{garantia_anos} años de garantía", text: "Por defectos de fabricación en marco y bisagras.", href: "/envios" },
        { icon: "uv", title: "Protección UV 400", text: "Bloqueo de rayos UVA y UVB en anteojos de sol.", href: "" },
        { icon: "chat", title: "Te ayudamos", text: "WhatsApp y correo.", href: "/contacto" },
      ],
    },
  },
  {
    type: "editorial",
    data: {
      title: "Lo que nadie",
      title_em: "te dice.",
      link: { label: "Todos los artículos", href: `${SHOP}/blogs/news` },
      items: [
        { href: `${SHOP}/blogs/news/%F0%9F%91%93-lentes-polarizadas-organicas-o-policarbonato`, img: "/assets/web/blog-lentes-polarizadas.jpg", date: "2026-02-04", category: "Anteojos de sol", title: "Lentes polarizadas: ¿orgánicas o policarbonato?" },
        { href: `${SHOP}/blogs/calidad-de-los-cristales-o-lentes/lo-que-nadie-te-dice`, img: "/assets/web/blog-lo-que-nadie-te-dice.jpg", date: "2026-04-10", category: "Calidad de cristales", title: "Lo que nadie te dice sobre la calidad de los lentes" },
        { href: `${SHOP}/blogs/news/la-importancia-de-proteger-los-ojos-con-anteojos`, img: "/assets/web/blog-proteger-ojos.jpg", date: "2025-03-28", category: "Salud visual", title: "La importancia de proteger los ojos con anteojos" },
        { href: `${SHOP}/blogs/news/beneficios-de-usar-anteojos-de-sol`, img: "/assets/web/blog-beneficios-sol.jpg", date: "2025-03-25", category: "Anteojos de sol", title: "Beneficios de usar anteojos de sol todo el año" },
      ],
    },
  },
  {
    type: "faq",
    data: { title: "Antes de", title_em: "comprar.", link: { label: "¿Otra duda? Escríbenos", href: "/contacto" }, placement: "home" },
  },
  {
    type: "instagram",
    data: {
      title: "@allistereyewear",
      link: { label: "Ver lookbook", href: "/lookbook" },
      follow_label: "Seguir en Instagram",
      images: [
        ig("01", "Hombre con anteojos ópticos negros"),
        ig("02", "Mujer con anteojos carey y cuello alto"),
        ig("03", "Mujer pelirroja con anteojos carey"),
        ig("05", "Mujer con anteojos negros en biblioteca"),
        ig("06", "Hombre con anteojos filtro azul en oficina"),
        ig("07", "Hombre pelirrojo con anteojos redondos"),
        ig("08", "Mujer rubia con anteojos de sol negros"),
        ig("09", "Hombre con anteojos de sol frente al mar"),
        ig("10", "Mujer con anteojos de sol mirando al cielo"),
        ig("11", "Hombre en velero con anteojos de sol"),
        ig("12", "Mujer con anteojos de sol y helado"),
        ig("04", "Mujer con anteojos ópticos translúcidos"),
      ],
    },
  },
  {
    type: "product_row",
    data: {
      anchor: "ofertas",
      title: "Precios rebajados,",
      title_em: "mismo estilo.",
      source: "ofertas",
      collection_slug: "",
      limit: 4,
      link: { label: "Ver todas las ofertas", href: "/coleccion?c=oferta", fallback_label: "" },
    },
  },
];

/** Páginas de contenido (antes escritas en el código): una sección "Página de texto" cada una. */
export const DEFAULT_PAGE_SECTIONS: Record<"nosotros" | "envios" | "terminos" | "privacidad" | "promocion-2x1", SeedSection[]> = {
  "promocion-2x1": [
    {
      type: "prose",
      data: {
        eyebrow: "2x1 en anteojos",
        title: "Dos anteojos.",
        title_em: "Más posibilidades.",
        body: [
          "Un par para ti y otro para regalar. O dos estilos para acompañarte en distintos momentos.",
          "Aprovecha el **2x1 de Allister**: combina anteojos de distintas colecciones y lleva gratis el de menor precio. Hasta el **23 de diciembre de 2026**.",
          "## ¿Cómo funciona?",
          "- **Elige dos anteojos.** Puedes elegir modelos de una misma colección o combinar distintas colecciones.\n- **Agrega ambos al carro.** Incluye los dos anteojos que quieres llevar.\n- **El de menor precio queda gratis automáticamente.** No necesitas ingresar un código.",
          "Todos nuestros anteojos incluyen estuche y {garantia_anos} años de garantía. Envío gratis a todo Chile.",
          "Descuento automático, no acumulable con otros códigos. Válido hasta agotar stock. [Ver todo el catálogo](/coleccion)",
        ].join("\n\n"),
        image: { src: "/assets/lookbook/05-anteojos-de-sol-amber-jaspeado-marron-ar-pol.jpg", alt: "Mujer con anteojos de sol Amber marrón jaspeado", focal: "" },
      },
    },
    {
      type: "category_tiles",
      data: { title: "Encuentra", title_em: "tu combinación.", link: { label: "Ver todo el catálogo", href: "/coleccion" }, collections: [] },
    },
  ],
  nosotros: [
    {
      type: "prose",
      data: {
        eyebrow: "Quiénes somos",
        title: "Calidad que se nota.",
        title_em: "Estilo que perdura.",
        body: [
          "Allister Eyewear® nació con una misión clara: llevar anteojos de calidad a quienes valoran el estilo, el cuidado visual y los detalles que marcan la diferencia.",
          "Somos una marca que se preocupa por la calidad, desde anteojos de sol con protección UV real hasta lentes de uso diario. En todas nuestras colecciones encontrarás materiales de alta calidad, lentes cuidadosamente seleccionados y diseños atemporales que trascienden las tendencias.",
          "Creemos que protegerse del sol o de las pantallas no debería ser un sacrificio estético ni de calidad. Por eso cada pieza Allister está pensada para acompañarte desde el día a día hasta los momentos que más importan.",
          "Somos una tienda exclusivamente online con despacho a todo Chile desde Santiago. Cada par viene con estuche, paño de limpieza y {garantia_anos} años de garantía.",
        ].join("\n\n"),
        image: { src: "/assets/web/banner-mujer-rubia-terraza.jpg", alt: "Mujer sonriendo con anteojos de sol Allister", focal: "" },
      },
    },
  ],
  envios: [
    {
      type: "prose",
      data: {
        eyebrow: "Envíos",
        title: "Envíos",
        title_em: "y cambios.",
        body: [
          "## Despacho",
          "Enviamos a todo Chile desde Santiago. El despacho es **gratis a todo Chile**.",
          "Los pedidos pagados antes de las {hora_corte} (días hábiles) se preparan el mismo día. Plazos estimados: Región Metropolitana {plazo_rm} días hábiles, regiones {plazo_regiones} días hábiles. Te avisamos por correo con el número de seguimiento cuando el pedido sale. Si el pedido no se puede entregar por una dirección incorrecta, destinatario ausente, rechazo del paquete o dirección en zona rural, vuelve a nuestra oficina para reprogramar el envío y el costo del reenvío corre por cuenta del cliente.",
          "## Cambios y devoluciones",
          "Para gestionar un cambio o una devolución escríbenos a {email} o por WhatsApp con tu número de pedido. Nuestro laboratorio revisa el producto para comprobar que volvió en las mismas condiciones en que se envió: no hacemos cambios ni devoluciones si los anteojos tienen signos de uso, rayas en los cristales o en el marco, u otros daños físicos. Los cambios están sujetos al stock disponible.",
          "Si el producto que compraste tiene una falla, tienes {dias_cambio} días hábiles para enviarlo a nuestro laboratorio. Las devoluciones de dinero se hacen entre 48 horas y 3 días hábiles desde que recibimos el pedido. Los gastos de envío de cambios y devoluciones son de responsabilidad del cliente.",
          "## Garantía",
          "Todos los anteojos Allister tienen {garantia_anos} años de garantía por defectos de fabricación (marco y bisagras). No cubre rayas por uso, golpes ni pérdida.",
          "Para gestionar un cambio escríbenos por WhatsApp o a {email} con tu número de pedido.",
        ].join("\n\n"),
        image: { src: "", alt: "", focal: "" },
      },
    },
  ],
  terminos: [
    {
      type: "prose",
      data: {
        eyebrow: "Legal · versión {version_legal}",
        title: "Términos",
        title_em: "y condiciones.",
        body: [
          "## 1. Vendedor",
          "{razon_social}, {direccion}, Chile. {nota_direccion} Contacto: {email}.",
          "## 2. Compra y pago",
          "Al confirmar un pedido reservamos las unidades por 48 horas. El pedido queda confirmado cuando el pago es aprobado por la pasarela (Flow o Mercado Pago). Los precios están en pesos chilenos e incluyen IVA. El costo de despacho se informa antes de pagar y el comprador acepta expresamente el total.",
          "## 3. Despacho",
          "Despachamos a todo Chile con los plazos indicados en la página de [envíos](/envios). Los plazos son estimados y dependen del transportista.",
          "## 4. Cambios, devoluciones y garantía {#cambios}",
          "Conforme a la Ley 19.496, el comprador puede retractarse dentro de 10 días desde la recepción cuando la compra se realizó por medios electrónicos, devolviendo el producto sin uso y en su empaque original. La garantía legal de 3 meses y la garantía voluntaria Allister de 3 años cubren defectos de fabricación.",
          "## 5. Códigos de descuento",
          "Los códigos son personales, no acumulables y pueden tener condiciones de compra mínima o vigencia. Allister puede desactivarlos en cualquier momento.",
          "## 6. Datos personales",
          "Tratamos los datos según la [política de privacidad](/privacidad), solo para gestionar la compra, el despacho y la comunicación relacionada.",
          "## 7. Ley aplicable",
          "Estos términos se rigen por la legislación chilena. Cualquier controversia se someterá a los tribunales de Santiago, sin perjuicio de los derechos del consumidor ante el SERNAC.",
        ].join("\n\n"),
        image: { src: "", alt: "", focal: "" },
      },
    },
  ],
  privacidad: [
    {
      type: "prose",
      data: {
        eyebrow: "Legal",
        title: "Política de",
        title_em: "privacidad.",
        body: [
          "Allister Eyewear trata tus datos personales conforme a la Ley 19.628 y la Ley 21.719 sobre protección de datos personales.",
          "## Qué datos recogemos",
          "Nombre, correo, teléfono y dirección de entrega al hacer un pedido; correo al suscribirte a novedades. No almacenamos datos de tarjetas: el pago lo procesan Flow (flow.cl) o Mercado Pago en sus propios sistemas.",
          "## Para qué",
          "Gestionar tu compra, despacho, garantía y comunicación relacionada. Solo enviamos promociones si aceptaste recibirlas, y puedes darte de baja cuando quieras.",
          "## Con quién se comparten",
          "Flow y Mercado Pago (pago), la empresa de transporte (despacho) y los proveedores técnicos que alojan la tienda (Vercel, Supabase). Nunca vendemos datos.",
          "## Tus derechos",
          "Puedes pedir acceso, rectificación o eliminación de tus datos escribiendo a {email}. Conservamos los datos de pedidos el tiempo exigido por la normativa tributaria.",
          "## Cookies",
          "Usamos solo cookies técnicas: el carro se guarda en tu navegador y el acceso al pedido usa una cookie de sesión. No usamos cookies publicitarias de terceros.",
        ].join("\n\n"),
        image: { src: "", alt: "", focal: "" },
      },
    },
  ],
};

/** Respaldo pintable (ids estables) cuando la BD no responde. */
export function fallbackSections(page: string): Section[] {
  const seed = page === "home" ? DEFAULT_SECTIONS : page in DEFAULT_PAGE_SECTIONS ? DEFAULT_PAGE_SECTIONS[page as keyof typeof DEFAULT_PAGE_SECTIONS] : [];
  return seed.map((s, i) => ({ ...s, id: `respaldo-${page}-${i}` }) as Section);
}

export const DEFAULT_FAQS: Array<Omit<Faq, "id" | "position">> = [
  {
    question: "¿Cuánto cuesta el envío y cuánto demora?",
    answer:
      "Enviamos a todo Chile desde Santiago. El despacho es gratis a todo Chile. Los pedidos pagados antes de las {hora_corte} (días hábiles) se preparan el mismo día: Región Metropolitana {plazo_rm} días hábiles, regiones {plazo_regiones} días hábiles. Te enviamos el número de seguimiento por correo. [Más sobre envíos](/envios).",
    placements: ["home"],
    visible: true,
  },
  {
    question: "¿Puedo cambiar o devolver mis anteojos?",
    answer:
      "Sí, escríbenos a {email} o por WhatsApp con tu número de pedido. Revisamos el producto: no hay cambios ni devoluciones si tiene signos de uso, rayas u otros daños. Los cambios están sujetos a stock. Si tu producto tiene una falla, tienes {dias_cambio} días hábiles para enviarlo a nuestro laboratorio. Los gastos de envío de cambios y devoluciones son del cliente. [Más sobre cambios](/envios).",
    placements: ["home"],
    visible: true,
  },
  {
    question: "¿Qué cubre la garantía?",
    answer: "Todos los anteojos Allister tienen {garantia_anos} años de garantía por defectos de fabricación (marco y bisagras). No cubre rayas por uso, golpes ni pérdida.",
    placements: ["home"],
    visible: true,
  },
  {
    question: "¿Los anteojos de sol protegen de los rayos UV?",
    answer: "Sí. Nuestros anteojos de sol tienen protección UV 400, que bloquea los rayos UVA y UVB. Los modelos polarizados además eliminan los reflejos en el agua, la nieve y el asfalto.",
    placements: ["home"],
    visible: true,
  },
  {
    question: "¿Qué medios de pago aceptan?",
    answer: "Pagas de forma segura con Webpay (vía Flow) o Mercado Pago: tarjetas de crédito y débito, y transferencia. Los precios están en pesos chilenos e incluyen IVA.",
    placements: ["home"],
    visible: true,
  },
  {
    question: "¿Cómo los contacto?",
    answer: "Por [WhatsApp al {whatsapp}]({whatsapp_url}) o a [{email}](mailto:{email}). Para un cambio, ten a mano tu número de pedido.",
    placements: ["home"],
    visible: true,
  },
];

export const FALLBACK_FAQS: Faq[] = DEFAULT_FAQS.map((f, i) => ({ ...f, id: `respaldo-${i}`, position: i }));

export const MENU_ORDER: MenuKey[] = ["header", "mobile", "footer_1", "footer_2", "footer_3"];
