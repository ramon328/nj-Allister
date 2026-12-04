import type { Metadata } from "next";
import { getSiteSettings } from "@/features/cms/queries";
import { phoneLabel, whatsappUrl } from "@/features/cms/tokens";

export const metadata: Metadata = { title: "Contacto", description: "Escríbenos por WhatsApp o correo para dudas sobre modelos, pedidos, cambios y garantía.", alternates: { canonical: "/contacto" } };

export default async function ContactPage() {
  const { contact, socials } = await getSiteSettings();
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container container--narrow">
          <div className="contact__head">
            <p className="eyebrow" data-reveal><span className="eyebrow__dot" />Contacto</p>
            <h1 className="h2" data-split>Hablemos.</h1>
          </div>
          <div className="contact" data-reveal-group>
            <a href={whatsappUrl(contact)} className="contact__card" target="_blank" rel="noopener"><span>WhatsApp</span><strong>{phoneLabel(contact)}</strong>{contact.hours ? <small>{contact.hours}</small> : null}</a>
            <a href={`mailto:${contact.email}`} className="contact__card"><span>Correo</span><strong>{contact.email}</strong>{contact.email_note ? <small>{contact.email_note}</small> : null}</a>
            {socials.instagram ? <a href={socials.instagram} className="contact__card" target="_blank" rel="noopener"><span>Instagram</span><strong>{socials.instagram_handle || "Instagram"}</strong><small>Novedades y lookbook</small></a> : null}
            {contact.address ? <div className="contact__card"><span>Dirección</span><strong>{contact.address}</strong>{contact.address_detail ? <small>{contact.address_detail}</small> : null}</div> : null}
          </div>
        </div>
      </section>
    </main>
  );
}
