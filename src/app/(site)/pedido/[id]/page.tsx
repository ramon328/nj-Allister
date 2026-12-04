import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { safeEqualHex } from "@/lib/auth/tokens";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionProfile } from "@/lib/auth/session";
import { reconcileOrderPayment } from "@/lib/payments/confirm";
import { mpConfigured } from "@/lib/payments/mercadopago";
import { getOrderGuest } from "@/features/orders/queries";
import { CancelOrder, OrderStatusBadge, OrderSummary, PayOrder, PaymentReturnBanner } from "@/features/orders/ui/order-view";
import { Banner } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getSiteSettings } from "@/features/cms/queries";
import { TrackPurchase } from "@/features/channels/ui/track-events";
import { contentId } from "@/lib/analytics/events";

export const metadata: Metadata = { title: "Tu pedido", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Pedido de invitado: acceso con el token del enlace (?k=), la cookie sembrada al pagar, o la propia cuenta. */
export default async function GuestOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(id).success) notFound();
  const admin = createAdminClient();
  const cookieToken = (await cookies()).get(`pedido_${id}`)?.value ?? "";
  const k = one(sp.k);
  const token = /^[a-f0-9]{48}$/.test(k) ? k : /^[a-f0-9]{48}$/.test(cookieToken) ? cookieToken : "";

  const detail = await getOrderGuest(id);
  if (!detail) notFound();
  const { order: o, items, events } = detail;

  const [profile, site] = await Promise.all([getSessionProfile(), getSiteSettings()]);
  const isOwner = profile && !profile.disabled && o.user_id === profile.id;
  if (!isOwner) {
    if (!token) {
      redirect("/pedido");
    }
    const { data: raw } = await admin.from("orders").select("guest_token").eq("id", id).maybeSingle();
    if (!safeEqualHex(raw?.guest_token, token)) notFound();
  }

  const conciliado = await reconcileOrderPayment(id);
  const effectiveToken = isOwner && o.guest_token ? o.guest_token : token;
  const estado = one(sp.estado);
  const nuevo = one(sp.nuevo) === "1";
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container container--narrow">
          <div className="order__head">
            <div>
              <p className="eyebrow"><span className="eyebrow__dot" />Pedido</p>
              <h1 className="h2">Pedido <em>#{o.number}</em></h1>
              <p className="muted">{formatDateTime(o.created_at)} · {o.guest_name}</p>
            </div>
            <OrderStatusBadge status={o.status} processing={conciliado === "processing" || o.payment_state === "processing"} />
          </div>
          {nuevo ? <Banner tone="success">Recibimos tu pedido y reservamos tus anteojos. Guarda este enlace (también va a tu correo): es tu acceso para pagar y seguirlo.</Banner> : null}
          <PaymentReturnBanner estado={conciliado === "processing" ? "pendiente" : estado || undefined} status={o.status} pago={one(sp.pago) || undefined} />
          {o.status === "pending" ? <PayOrder orderId={o.id} token={effectiveToken} total={o.total_clp} totalChanged={one(sp.total) === "cambio"} mercadoPago={mpConfigured()} /> : null}
          <OrderSummary order={o} items={items} events={events} />
          {o.status === "pending" ? <CancelOrder orderId={o.id} token={effectiveToken} /> : null}
          <p className="muted">¿Dudas con tu pedido? Escríbenos a {site.contact.email} o por WhatsApp indicando el número #{o.number}.</p>
        </div>
      </section>
      {/* Purchase en el navegador (deduplicado con el envío del servidor por event_id). */}
      {(o.status !== "pending" && o.status !== "cancelled") || conciliado === "paid" ? (
        <TrackPurchase
          orderId={o.id}
          value={o.total_clp}
          paidAt={o.paid_at ?? (conciliado === "paid" ? new Date().toISOString() : null)}
          items={items.map((i) => ({ id: contentId(i.sku, i.product_id), name: i.name, price: i.unit_price_clp, quantity: i.quantity }))}
        />
      ) : null}
    </main>
  );
}