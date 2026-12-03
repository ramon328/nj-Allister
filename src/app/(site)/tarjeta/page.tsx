import Link from "next/link";
import type { Metadata } from "next";
import { appleWalletConfigured } from "@/features/card/apple-pass";
import { QrCollector } from "@/features/card/ui/qr-collector";
import { ShareCard } from "@/features/card/ui/share-card";
import { getSiteSettings } from "@/features/cms/queries";
import { SiteImg } from "@/features/site/components/site-img";

export const metadata: Metadata = {
  title: "Tarjeta digital",
  description: "Tu tarjeta en la Wallet, el QR para entregarla y el recolector de proveedores.",
  // Página de uso propio: se llega por el enlace, no por buscador.
  robots: { index: false, follow: false },
};

// Web de presentación (ES/EN): es lo que se comparte y lo que lleva el QR,
// tanto el del pase como public/assets/img/brand/qr-tarjeta.svg.
const CARD_URL = "https://allister-marca.vercel.app";

// Contacto de la tarjeta: los datos de Allister, no los del resto del sitio.
const CARD_PHONE = "+56 9 5000 6843";
const CARD_WHATSAPP = "https://wa.me/56950006843";
const CARD_EMAIL = "pilar.reyesr@allister-eyewear.com";

export default async function CardPage() {
  const { socials } = await getSiteSettings();
  const wallet = appleWalletConfigured();
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container container--narrow dcard">
          <div className="dcard__front" aria-label="Tarjeta Allister Eyewear">
            <div className="dcard__brand">
              <SiteImg src="/assets/img/brand/logo-icon.webp" alt="" width={512} height={512} sizes="34px" eager />
              <span>Allister Eyewear<sup>®</sup></span>
            </div>
            <div>
              <p className="eyebrow eyebrow--light"><span className="eyebrow__dot" />Anteojos de autor</p>
              <h1 className="dcard__claim">El nivel que <em>podemos lograr.</em></h1>
              <p className="dcard__person">Pilar Reyes</p>
            </div>
            <p className="dcard__lines">Filtro azul · Polarizada · Magnética</p>
          </div>

          <p className="dcard__intro">
            Tu tarjeta de presentación. Agrégala a tu Wallet para tenerla siempre a mano
            y muestra el QR: quien lo escanea llega a la presentación de marca y desde ahí
            guarda tu contacto en su propia Wallet. Más abajo guardas los QR de los
            proveedores que vayas conociendo.
          </p>

          <div className="dcard__actions">
            {wallet ? (
              <a className="btn btn--dark" href="/tarjeta.pkpass">
                Agregar a Apple Wallet
                <span className="btn__icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h3" /></svg>
                </span>
              </a>
            ) : null}
            <a className={wallet ? "btn btn--ghost" : "btn btn--dark"} href="/tarjeta.vcf">
              Guardar contacto
              <span className="btn__icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 4v12m0 0-4-4m4 4 4-4M5 20h14" /></svg>
              </span>
            </a>
            <ShareCard url={CARD_URL} qr="/assets/img/brand/qr-tarjeta.svg" />
            <a className="btn btn--ghost" href={CARD_WHATSAPP} target="_blank" rel="noopener">
              WhatsApp
              <span className="btn__icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M5 19l1.2-3.6A8 8 0 1 1 9.4 18.2L5 19z" /></svg>
              </span>
            </a>
          </div>

          <dl className="dcard__meta">
            <div><dt>WhatsApp</dt><dd><a href={CARD_WHATSAPP} target="_blank" rel="noopener">{CARD_PHONE}</a></dd></div>
            <div><dt>Correo</dt><dd><a href={`mailto:${CARD_EMAIL}`}>{CARD_EMAIL}</a></dd></div>
            <div><dt>Tienda</dt><dd><Link href="/">allister-eyewear.com</Link></dd></div>
            <div><dt>Instagram</dt><dd><a href={socials.instagram} target="_blank" rel="noopener">{socials.instagram_handle}</a></dd></div>
          </dl>

          <div className="dcard__howto">
            <h2>Cómo usarla en el iPhone</h2>
            <ol>
              {wallet ? <li><strong>Tenerla contigo:</strong> “Agregar a Apple Wallet” y luego “Agregar”. Queda junto a tus tarjetas y la abres sin buscar el navegador.</li> : null}
              <li><strong>Entregarla:</strong> “Mostrar QR” y que el proveedor apunte su cámara. Llega a la presentación de marca y ahí agrega tu tarjeta a su Wallet.</li>
              <li><strong>Por mensaje:</strong> “Compartir” manda el mismo enlace por WhatsApp, correo o AirDrop.</li>
              <li><strong>Recibir la de ellos:</strong> abajo, “Escanear QR” lee el código del proveedor y lo guarda en este teléfono.</li>
              <li><strong>Acceso rápido:</strong> en Safari, botón Compartir → “Agregar a pantalla de inicio”.</li>
            </ol>
            <p className="dcard__hint">Si abriste este enlace dentro de Instagram o WhatsApp y Wallet no responde, toca el menú “···” y elige “Abrir en Safari”.</p>
          </div>

          <QrCollector />
        </div>
      </section>
    </main>
  );
}
