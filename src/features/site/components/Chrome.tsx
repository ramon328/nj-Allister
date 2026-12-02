"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { announcements } from "../data";
import type { MenuItem } from "@/features/cms/schemas";
import { gsap, lockScroll, reduced } from "../motion";
import { CartButton } from "@/features/cart/ui/cart-button";
import { UserMenu } from "@/features/account/ui/user-menu";
import { SiteImg } from "./site-img";

/* ------------------------------------------------------------------------
   Top bar: announcement strip + floating pill nav + fullscreen menu
   ------------------------------------------------------------------------ */
/** Datos del CMS que necesita la barra (el layout los lee en el servidor). */
export type TopBarContent = {
  logoUrl: string;
  brandName: string;
  header: MenuItem[];
  mobile: MenuItem[];
  phone: string;
  whatsappUrl: string;
  email: string;
  socials: { instagram: string; tiktok: string; facebook: string };
};

export function TopBar({ announcements: announce, content }: { announcements?: string[]; content: TopBarContent }) {
  const { header, mobile: menuLinks } = content;
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);
  const announceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const y = window.scrollY;
        setScrolled(y > 60);
        if (y > 500 && y > lastY.current + 8 && !open) setHidden(true);
        else if (y < lastY.current - 8 || y < 500) setHidden(false);
        lastY.current = y;
        ticking = false;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [open]);

  useEffect(() => {
    lockScroll(open);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Announcement marquee driven by GSAP so it shares the ticker.
  useEffect(() => {
    const track = announceRef.current;
    if (!track || reduced()) return;
    const tween = gsap.to(track, { xPercent: -50, ease: "none", duration: 36, repeat: -1 });
    return () => { tween.kill(); };
  }, []);

  const base = announce && announce.length ? announce : announcements;
  const items = [...base, ...base];

  return (
    <>
      <header className={`top ${scrolled ? "is-scrolled" : ""} ${hidden ? "is-hidden" : ""} ${open ? "is-menu-open" : ""}`}>
        <div className="announce" role="region" aria-label="Promociones">
          <div className="announce__clip">
            <div className="announce__track" ref={announceRef}>
              {items.map((t, i) => (<span key={i}>{t}<i /></span>))}
            </div>
          </div>
        </div>
        <div className="nav">
          <div className="nav__pill">
            <Link href="/" className="nav__logo" aria-label={`${content.brandName}, inicio`} onClick={() => setOpen(false)}>
              <SiteImg src={content.logoUrl} alt={content.brandName} width={1117} height={360} sizes="110px" eager />
            </Link>
            <nav className="nav__links" aria-label="Principal">
              {header.map((l, i) => <a key={i} href={l.href} className={l.highlight ? "nav__offer" : undefined}>{l.label}</a>)}
            </nav>
            <div className="nav__actions">
              <SearchForm className="nav__search" id="buscar-top" />
              <a href={SEARCH} className="nav__icon nav__icon--search" aria-label="Buscar en el catálogo">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>
              </a>
              <UserMenu />
              <CartButton />
              <button
                className="nav__burger"
                aria-label={open ? "Cerrar menú" : "Abrir menú"}
                aria-expanded={open}
                aria-controls="menu"
                onClick={() => {
                  // Al abrir el menú el header vuelve a mostrarse (se hace aquí y no en un efecto).
                  if (!open) setHidden(false);
                  setOpen((v) => !v);
                }}
              >
                <span /><span />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className={`menu ${open ? "is-open" : ""}`} id="menu" aria-hidden={!open}>
        <div className="menu__inner">
          <SearchForm className="menu__search" id="buscar-menu" />
          <nav className="menu__links" aria-label="Menú móvil">
            {menuLinks.map((l, i) => (
              <a key={i} href={l.href} className={l.highlight ? "nav__offer" : undefined} style={{ "--i": i } as React.CSSProperties} onClick={() => setOpen(false)}>
                <small>{String(i + 1).padStart(2, "0")}</small>{l.label}
              </a>
            ))}
          </nav>
          <div className="menu__aside" style={{ "--i": menuLinks.length } as React.CSSProperties}>
            <div className="menu__img">
              <SiteImg src="/assets/web/banner-luxe-ryder-mujer.jpg" alt="Mujer con anteojos Ryder espejados de Allister" sizes="(max-width: 900px) 90vw, 30vw" />
            </div>
            <p className="menu__contact">
              <a href={content.whatsappUrl}>{content.phone}</a>
              <a href={`mailto:${content.email}`}>{content.email}</a>
            </p>
            <p className="menu__social">
              {content.socials.instagram ? <a href={content.socials.instagram}>Instagram</a> : null}
              {content.socials.tiktok ? <a href={content.socials.tiktok}>TikTok</a> : null}
              {content.socials.facebook ? <a href={content.socials.facebook}>Facebook</a> : null}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

const SEARCH = "/coleccion";

/** Búsqueda nativa (GET a /coleccion?q=): funciona sin JS y reutiliza el filtro del catálogo. */
function SearchForm({ className, id }: { className: string; id: string }) {
  return (
    <form action={SEARCH} method="get" role="search" className={className}>
      <label htmlFor={id} className="sr-only">Buscar anteojos</label>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>
      <input id={id} type="search" name="q" placeholder="Buscar anteojos" minLength={2} maxLength={60} autoComplete="off" enterKeyHint="search" />
    </form>
  );
}
