import type { Metadata } from "next";
import { getSiteSettings } from "@/features/cms/queries";
import { whatsappUrl } from "@/features/cms/tokens";

export const metadata: Metadata = { title: { absolute: "Próximamente · Allister Eyewear" }, robots: { index: false } };

export default async function ComingSoonPage() {
  const { brand, contact, socials } = await getSiteSettings();
  return (
    <main className="soon">
      <div className="grain" aria-hidden="true" />
      <div className="soon__inner">
        <img className="soon__logo" src={brand.logo_light_url} alt={brand.name} width="260" height="84" />
        <h1 className="soon__title"><span className="line"><span>Próximamente.</span></span></h1>
        <p className="soon__text">Estamos preparando algo nuevo.</p>
        <p className="soon__links">
          {socials.instagram ? <a href={socials.instagram}>Instagram</a> : null}
          <a href={whatsappUrl(contact)}>WhatsApp</a>
          <a href={`mailto:${contact.email}`}>{contact.email}</a>
        </p>
      </div>
    </main>
  );
}
