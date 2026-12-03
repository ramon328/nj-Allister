import type { ReactNode } from "react";
import type { Metadata } from "next";
import { TopBar } from "@/features/site/components/Chrome";
import { Footer } from "@/features/site/components/Sections";
import { MotionRoot } from "@/features/site/motion-root";
import { CartDrawer } from "@/features/cart/ui/cart-drawer";
import { getSettings } from "@/features/catalog/queries";
import { getLivePromotions } from "@/features/promotions/queries";
import { AccountProvider } from "@/features/account/ui/account-provider";
import { getMenus, getPreviewAnnouncement, getSiteSettings, isPreview } from "@/features/cms/queries";
import { phoneLabel, whatsappUrl } from "@/features/cms/tokens";
import { getPixelConfig, getVerificationMetadata } from "@/features/channels/queries";
import { hasAnyPixel } from "@/features/channels/schemas";
import { Pixels } from "@/features/channels/ui/pixels";
import { PreviewBridge } from "@/features/cms/preview-bridge";
import { KlaviyoOnsite } from "@/features/klaviyo/ui/klaviyo-onsite";
import { klaviyoSiteId } from "@/lib/analytics/events";

/** Verificación de dominio (Meta / Google / TikTok) desde /admin/canales. */
export async function generateMetadata(): Promise<Metadata> {
  return getVerificationMetadata();
}

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const [settings, site, menus, preview, pixels, draftAnnouncement, promotions] = await Promise.all([getSettings(), getSiteSettings(), getMenus(), isPreview(), getPixelConfig(), getPreviewAnnouncement(), getLivePromotions()]);
  const klaviyo = klaviyoSiteId(process.env.NEXT_PUBLIC_KLAVIYO_SITE_ID);
  return (
    <MotionRoot>
      <AccountProvider>
        <a className="skip-link" href="#contenido">Ir al contenido</a>
        {preview ? (
          <div className="cms-preview" role="status">
            <span>Vista previa con borradores: solo tú la ves.</span>
            <a href="/api/admin/contenido/vista-previa?salir=1">Salir de la vista previa</a>
          </div>
        ) : null}
        {preview ? <PreviewBridge /> : null}
        <TopBar
          announcements={draftAnnouncement ?? settings.announcement}
          content={{
            logoUrl: site.brand.logo_url,
            brandName: site.brand.name,
            header: menus.header.items,
            mobile: menus.mobile.items,
            phone: phoneLabel(site.contact),
            whatsappUrl: whatsappUrl(site.contact),
            email: site.contact.email,
            socials: site.socials,
          }}
        />
        <CartDrawer freeShippingMin={settings.free_shipping_min_clp} shipping={settings.shipping_clp} promotions={promotions} />
        {children}
        <Footer site={site} menus={menus} />
        {hasAnyPixel(pixels) && !preview ? <Pixels config={pixels} /> : null}
        {klaviyo && !preview ? <KlaviyoOnsite siteId={klaviyo} /> : null}
      </AccountProvider>
    </MotionRoot>
  );
}
