import { collections, type Collection } from "../data";
import { ArrowIcon, Button, LinkUnderline } from "./ui";
import { SiteImg } from "./site-img";
import { ProductCard } from "@/features/catalog/ui/product-card";
import type { ProductCard as Card } from "@/features/catalog/queries";
import type { CollectionView } from "@/lib/supabase/database.types";
import type {
  BannerData,
  BenefitsData,
  CategoryTilesData,
  EditorialData,
  Faq as FaqItem,
  FaqSectionData,
  HeroData,
  InstagramData,
  Menus,
  ProductRowData,
  SiteSettings,
  TextData,
} from "@/features/cms/schemas";
import { dateLabel, fill, fillOr, phoneLabel, richParagraphs, richText, whatsappUrl, type TokenVars } from "@/features/cms/tokens";

/* Secciones de la portada: componentes de servidor, sin JS en el cliente.
   Scroll nativo, clics normales; el único movimiento es el fade-in corto de [data-reveal].
   El contenido viene del CMS (/admin/contenido); ver src/features/cms. */

export type ShopTerms = { shipping: number; freeShippingMin: number };

/** "Encuentra" + <em>"tus anteojos."</em> */
const Title = ({ title, em }: { title: string; em?: string }) => <>{title}{em ? <> <em>{em}</em></> : null}</>;

/* ------------------------------------------------------------------------
   Hero — oferta concreta + 2 CTAs, una sola imagen (LCP rápido)
   ------------------------------------------------------------------------ */
export function Hero({ data, vars }: { data: HeroData; vars: TokenVars }) {
  return (
    <section className="hero" id="hero">
      <div className="hero__media">
        <SiteImg
          src={data.image.src}
          alt={data.image.alt}
          sizes="100vw"
          eager
          style={data.image.focal ? { objectPosition: data.image.focal } : undefined}
        />
      </div>
      <div className="hero__content">
        {data.offer ? <p className="hero__offer">{fill(data.offer, vars)}</p> : null}
        <h1 className="hero__title">
          <span className="line">{data.title}</span>
          {data.title_em ? <span className="line"><em>{data.title_em}</em></span> : null}
        </h1>
        {data.lead ? <p className="hero__lead">{data.lead}</p> : null}
        {data.ctas.length ? (
          <div className="hero__cta">
            {data.ctas.map((c, i) => <Button key={i} href={c.href} variant={c.variant}>{fillOr(c.label, vars, c.fallback_label)}</Button>)}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Categorías — tiles por colección (datos de Supabase, con respaldo local)
   ------------------------------------------------------------------------ */
function CategoryTile({ c, eager }: { c: Collection; eager: boolean }) {
  return (
    <a href={c.href} className={`card card--${c.id}`}>
      <div className="card__shell">
        <figure className="card__media">
          <SiteImg src={c.img} alt={c.alt} sizes="(max-width: 768px) 50vw, 40vw" eager={eager} />
        </figure>
        <span className={`badge ${c.badgeAccent ? "badge--accent" : ""}`}>{c.badge}</span>
        <div className="card__body">
          <p className="card__kicker">{c.kicker}</p>
          <h3 className="card__title">{c.title}</h3>
          {c.text && <p className="card__text">{c.text}</p>}
          <span className="card__arrow"><ArrowIcon /></span>
        </div>
      </div>
    </a>
  );
}

export function toTiles(db: CollectionView[]): Collection[] {
  if (!db.length) return collections;
  return db.map((c, i) => {
    const base = collections.find((x) => x.href.includes(`c=${c.slug}`)) ?? collections[Math.min(i, collections.length - 1)];
    return {
      ...base,
      href: `/coleccion?c=${c.slug}`,
      img: c.image_url ?? base.img,
      alt: c.name,
      badge: c.badge ?? base.badge,
      kicker: [c.tagline, `${c.product_count} modelos`].filter(Boolean).join(" · "),
      title: c.name,
      text: c.description ?? base.text,
    };
  });
}

export function Categories({ data, collections: all }: { data: CategoryTilesData; collections: CollectionView[] }) {
  // Vacío = todas las colecciones visibles en su orden; si no, las elegidas en ese orden.
  const picked = data.collections.length ? data.collections.map((slug) => all.find((c) => c.slug === slug)).filter((c): c is CollectionView => Boolean(c)) : all;
  const tiles = toTiles(picked);
  return (
    <section className="section section--tight collections" id="colecciones" aria-labelledby="cat-title">
      <div className="container">
        <div className="section__head">
          <h2 className="h2" id="cat-title"><Title title={data.title} em={data.title_em} /></h2>
          <LinkUnderline href={data.link.href}>{data.link.label}</LinkUnderline>
        </div>
        <div className="bento">
          {tiles.map((c, i) => <CategoryTile key={c.href} c={c} eager={i === 0} />)}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Fila de productos (destacados / ofertas / colección)
   ------------------------------------------------------------------------ */
export function ProductRow({ id, data, vars, products }: { id: string; data: ProductRowData; vars: TokenVars; products: Card[] }) {
  if (products.length === 0) return null;
  const label = fillOr(data.link.label, vars, data.link.fallback_label);
  return (
    <section className="section section--tight featured" id={id} aria-labelledby={`${id}-title`}>
      <div className="container">
        <div className="section__head">
          <h2 className="h2" id={`${id}-title`}><Title title={data.title} em={data.title_em} /></h2>
          <LinkUnderline href={data.link.href}>{label}</LinkUnderline>
        </div>
        <div className="pgrid">
          {products.map((p) => <ProductCard key={p.id} p={p} />)}
        </div>
        <div className="featured__more">
          <Button href={data.link.href} variant="dark">{label}</Button>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Banner de temporada — foto a sangre con CTA
   ------------------------------------------------------------------------ */
export function SeasonBanner({ id, data }: { id: string; data: BannerData }) {
  return (
    <section className="zoom" aria-labelledby={`${id}-title`}>
      <figure className="zoom__media">
        <SiteImg src={data.image.src} alt={data.image.alt} sizes="100vw" style={data.image.focal ? { objectPosition: data.image.focal } : undefined} />
      </figure>
      <div className="zoom__text">
        <h2 className="h2" id={`${id}-title`}>{data.title}{data.title_em ? <><br /><em>{data.title_em}</em></> : null}</h2>
        {data.text ? <p>{data.text}</p> : null}
        <Button href={data.cta.href} variant="light">{data.cta.label}</Button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Beneficios — franja de confianza
   ------------------------------------------------------------------------ */
const icons = {
  ship: (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9h16v13H3zM19 13h6l4 4v5h-10z" /><circle cx="8" cy="24" r="2.2" /><circle cx="23" cy="24" r="2.2" /></svg>
  ),
  pay: (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="7" width="26" height="18" rx="3" /><path d="M3 12h26M8 20h5" /></svg>
  ),
  guarantee: (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"><path d="M16 3l3.5 4.5L25 6l.5 5.7L30 15l-4.5 3.3L25 24l-5.5-1.5L16 27l-3.5-4.5L7 24l-.5-5.7L2 15l4.5-3.3L7 6l5.5 1.5z" /><path d="m12 15 3 3 5-6" /></svg>
  ),
  uv: (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"><circle cx="16" cy="16" r="5" /><path d="M16 3v4M16 25v4M3 16h4M25 16h4M6.8 6.8l2.8 2.8M22.4 22.4l2.8 2.8M6.8 25.2l2.8-2.8M22.4 9.6l2.8-2.8" /></svg>
  ),
  chat: (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"><path d="M5 26l1.7-5A10.5 10.5 0 1 1 11 25.2L5 26z" /></svg>
  ),
};

export function Benefits({ data, vars }: { data: BenefitsData; vars: TokenVars }) {
  return (
    <section className="benefits" aria-label="Por qué comprar en Allister">
      <div className="container">
        <ul className="benefits__list">
          {data.items.map((b, i) => {
            const inner = (
              <>
                <span className="benefits__icon" aria-hidden="true">{icons[b.icon]}</span>
                <h3>{fill(b.title, vars)}</h3>
                <p>{fill(b.text, vars)}</p>
              </>
            );
            return <li key={i}>{b.href ? <a href={b.href}>{inner}</a> : inner}</li>;
          })}
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Editorial — artículos del blog como tiles de inspiración
   ------------------------------------------------------------------------ */
export function Editorial({ data }: { data: EditorialData }) {
  return (
    <section className="section section--tight journal" id="blog" aria-labelledby="blog-title">
      <div className="container">
        <div className="section__head">
          <h2 className="h2" id="blog-title"><Title title={data.title} em={data.title_em} /></h2>
          <LinkUnderline href={data.link.href}>{data.link.label}</LinkUnderline>
        </div>
        <ul className="journal__grid">
          {data.items.map((a) => (
            <li key={a.href}>
              <a href={a.href} className="journal__card">
                <figure><SiteImg src={a.img} alt="" sizes="(max-width: 640px) 50vw, 25vw" /></figure>
                <span className="journal__meta">{a.category ? <><em>{a.category}</em> · </> : null}<time dateTime={a.date}>{dateLabel(a.date)}</time></span>
                <span className="journal__title">{a.title}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Preguntas frecuentes — <details> nativo; preguntas del CMS (site_faqs)
   ------------------------------------------------------------------------ */
export function Faq({ data, faqs, vars }: { data: FaqSectionData; faqs: FaqItem[]; vars: TokenVars }) {
  if (faqs.length === 0) return null;
  return (
    <section className="section section--tight faq" id="preguntas" aria-labelledby="faq-title">
      <div className="container faq__grid">
        <div className="faq__head">
          <h2 className="h2" id="faq-title"><Title title={data.title} em={data.title_em} /></h2>
          <LinkUnderline href={data.link.href}>{data.link.label}</LinkUnderline>
        </div>
        <div className="faq__list">
          {faqs.map((f) => (
            <details key={f.id} className="faq__item">
              <summary>{fill(f.question, vars)}<span className="faq__icon" aria-hidden="true" /></summary>
              <p>{richText(f.answer, vars)}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Instagram — grilla de fotos + seguir
   ------------------------------------------------------------------------ */
export function Instagram({ data, instagramUrl }: { data: InstagramData; instagramUrl: string }) {
  const href = instagramUrl || data.link.href;
  return (
    <section className="section section--tight lookbook" id="lookbook" aria-labelledby="ig-title">
      <div className="container">
        <div className="section__head">
          <h2 className="h2" id="ig-title">{data.title}</h2>
          <LinkUnderline href={data.link.href}>{data.link.label}</LinkUnderline>
        </div>
        <ul className="ig__grid">
          {data.images.map((it) => (
            <li key={it.src}>
              <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`${it.alt} (abre Instagram)`}>
                <SiteImg src={it.src} alt={it.alt} sizes="(max-width: 640px) 33vw, 16vw" style={it.focal ? { objectPosition: it.focal } : undefined} />
              </a>
            </li>
          ))}
        </ul>
        <div className="featured__more">
          <Button href={href} variant="dark">{data.follow_label}</Button>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Texto libre — título opcional + párrafos con enlaces
   ------------------------------------------------------------------------ */
export function TextSection({ id, data, vars }: { id: string; data: TextData; vars: TokenVars }) {
  return (
    <section className="section section--tight" aria-labelledby={data.title ? `${id}-title` : undefined}>
      <div className="container container--narrow prose">
        {data.title ? <h2 className="h2" id={`${id}-title`}><Title title={data.title} em={data.title_em} /></h2> : null}
        {richParagraphs(data.body, vars)}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------
   Footer
   ------------------------------------------------------------------------ */
export function Footer({ site, menus }: { site: SiteSettings; menus: Menus }) {
  const { brand, contact, socials, policies } = site;
  const wa = whatsappUrl(contact);
  const claim = brand.claim.split("\n");
  const address = contact.address && !/[.!?]$/.test(contact.address) ? `${contact.address}.` : contact.address;
  return (
    <footer className="footer" id="contacto">
      <div className="container">
        <div className="footer__top">
          <div className="footer__brand">
            {/* eslint-disable-next-line @next/next/no-img-element -- logo liviano del footer, sin optimizador */}
            <img src={brand.logo_light_url} alt={brand.name} width="220" height="71" loading="lazy" />
            {brand.claim ? <p>{claim.map((l, i) => <span key={i}>{i > 0 ? <br /> : null}{l}</span>)}</p> : null}
            <div className="footer__social">
              {socials.instagram ? <a href={socials.instagram} aria-label="Instagram"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r=".8" fill="currentColor" /></svg></a> : null}
              {socials.tiktok ? <a href={socials.tiktok} aria-label="TikTok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.5 3 2.5 5 5.5 5.3" /></svg></a> : null}
              {socials.facebook ? <a href={socials.facebook} aria-label="Facebook"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><path d="M14 8h3V4h-3a4 4 0 0 0-4 4v3H7v4h3v6h4v-6h3l1-4h-4V8z" /></svg></a> : null}
              <a href={wa} aria-label="WhatsApp"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round"><path d="M4 20l1.3-3.8A8.5 8.5 0 1 1 8.4 19L4 20z" /><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 .8a4 4 0 0 1-2-2l.8-1-1-2L9 9.5z" /></svg></a>
            </div>
          </div>
          {(["footer_1", "footer_2"] as const).map((k) =>
            menus[k].items.length ? (
              <nav key={k} className="footer__col" aria-label={menus[k].title || "Enlaces"}>
                {menus[k].title ? <h4>{menus[k].title}</h4> : null}
                {menus[k].items.map((l, i) => <a key={i} href={l.href}>{l.label}</a>)}
              </nav>
            ) : null,
          )}
          <div className="footer__col">
            <h4>{menus.footer_3.title || "Contacto"}</h4>
            <a href={wa}>{phoneLabel(contact)}</a>
            <a href={`mailto:${contact.email}`}>{contact.email}</a>
            {menus.footer_3.items.map((l, i) => <a key={i} href={l.href}>{l.label}</a>)}
            {address || contact.address_note ? <p>{address}{address && contact.address_note ? <br /> : null}{contact.address_note}</p> : null}
          </div>
        </div>
        <div className="footer__bottom">
          <p>© {new Date().getFullYear()} {brand.name}®. Todos los derechos reservados.</p>
          {policies.payments_title || policies.payments_text ? (
            <p className="footer__pay">
              {policies.payments_title ? <span className="footer__pay-label">{policies.payments_title}</span> : null}
              {policies.payments_text ? <span>{policies.payments_text}</span> : null}
            </p>
          ) : null}
        </div>
      </div>
      <div className="footer__giant" aria-hidden="true">ALLISTER</div>
    </footer>
  );
}
