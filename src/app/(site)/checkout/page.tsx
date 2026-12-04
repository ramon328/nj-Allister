import type { Metadata } from "next";
import { Banner } from "@/components/ui";
import { GuestCheckoutForm } from "@/features/orders/ui/guest-checkout-form";
import { getSettings } from "@/features/catalog/queries";
import { getLivePromotions } from "@/features/promotions/queries";
import { getSessionProfile } from "@/lib/auth/session";
import { TrackInitiateCheckout } from "@/features/channels/ui/track-events";

export const metadata: Metadata = { title: "Finalizar compra", robots: { index: false } };

export default async function CheckoutPage() {
  const [s, promotions] = await Promise.all([getSettings(), getLivePromotions()]);
  const profile = await getSessionProfile();
  const sessionEmail = profile && !profile.disabled ? profile.email : null;
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container">
          <div className="section__head"><p className="eyebrow"><span className="eyebrow__dot" />Finalizar compra</p><h1 className="h2">Datos de <em>entrega.</em></h1></div>
          {sessionEmail ? (
            <Banner tone="info">Comprando como <strong>{sessionEmail}</strong>. El pedido quedará guardado en tu cuenta. <a href="/cuenta" className="link-underline">Ir a mi cuenta</a></Banner>
          ) : (
            <p className="muted" style={{ margin: "0 0 1rem" }}>¿Tienes cuenta? <a href="/cuenta?next=/checkout" className="link-underline">Inicia sesión</a> para guardar el pedido en tu cuenta — o sigue sin registro, como prefieras.</p>
          )}
          <GuestCheckoutForm freeShippingMin={s.free_shipping_min_clp} shipping={s.shipping_clp} defaultEmail={sessionEmail ?? undefined} promotions={promotions} />
        </div>
      </section>
      <TrackInitiateCheckout />
    </main>
  );
}
