"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { safeEqualHex } from "@/lib/auth/tokens";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { createFlowPayment, flowCommerceOrder, flowConfigured } from "@/lib/payments/flow";
import { createMPPreference, mpConfigured } from "@/lib/payments/mercadopago";

const input = z.object({ orderId: z.string().uuid(), token: z.string().regex(/^[a-f0-9]{48}$/), acceptedTotal: z.number().int().nonnegative(), provider: z.enum(["flow", "mercadopago"]) });

/**
 * Inicia el pago de un pedido pendiente en Flow (Webpay, tarjetas, transferencia) o en
 * Mercado Pago (Checkout Pro): crea el cobro, guarda la URL en el pedido y redirige a la pasarela. `acceptedTotal` es el
 * total que el comprador vio y aceptó; si cambió (envío fijado por el admin),
 * se vuelve al pedido para que lo vea antes de pagar.
 */
export async function startGuestPayment(rawOrderId: string, rawToken: string, rawAcceptedTotal: number, rawProvider: string = "flow"): Promise<never> {
  const parsed = input.safeParse({ orderId: rawOrderId, token: rawToken, acceptedTotal: rawAcceptedTotal, provider: rawProvider });
  if (!parsed.success) redirect("/");
  const { orderId, token, acceptedTotal, provider } = parsed.data;
  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, number, status, total_clp, subtotal_clp, shipping_clp, payment_url, payment_method, payment_amount_clp, guest_email, guest_token")
    .eq("id", orderId)
    .maybeSingle();
  if (!order || !safeEqualHex(order.guest_token, token)) redirect("/");
  const back = `/pedido/${orderId}?k=${token}`;
  // La vuelta desde la pasarela no lleva el token: cookie httpOnly acotada a la ruta del pedido.
  (await cookies()).set(`pedido_${orderId}`, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: `/pedido/${orderId}`, maxAge: 60 * 60 * 24 * 30 });
  if (order.status !== "pending") redirect(back);
  if (!(provider === "mercadopago" ? mpConfigured() : flowConfigured())) redirect(`${back}&pago=sin-configurar`);
  const amount = order.total_clp;
  if (amount !== acceptedTotal) redirect(`${back}&total=cambio`);
  if (provider === "mercadopago") await startMercadoPago(order, amount, back);
  if (order.payment_url && order.payment_method === "flow" && order.payment_amount_clp === amount) redirect(order.payment_url);

  const origin = publicEnv.siteUrl;
  // Si ya hubo un cobro Flow por otro monto, el nuevo necesita otro commerceOrder.
  const commerceOrder = flowCommerceOrder(orderId, order.payment_method === "flow" && order.payment_url ? String(amount) : undefined);
  let paymentUrl: string;
  let paymentId: string;
  try {
    const r = await createFlowPayment({
      commerceOrder,
      subject: `Pedido #${order.number} · Allister Eyewear`,
      amount,
      email: order.guest_email,
      urlConfirmation: `${origin}/api/webhooks/flow`,
      urlReturn: `${origin}/api/flow/retorno`,
    });
    paymentUrl = r.url;
    paymentId = String(r.flowOrder);
  } catch (e) {
    console.error("[flow] crear cobro", e instanceof Error ? e.message : e);
    redirect(`${back}&pago=error`);
  }
  await admin.from("orders").update({ payment_method: "flow", payment_id: paymentId, payment_url: paymentUrl, payment_amount_clp: amount }).eq("id", orderId);
  redirect(paymentUrl);
}

/** Mercado Pago Checkout Pro: un ítem con el total ya aceptado (descuentos y despacho incluidos). Siempre redirige. */
async function startMercadoPago(order: { id: string; number: number; payment_url: string | null; payment_method: string | null; payment_amount_clp: number | null; guest_email: string }, amount: number, back: string): Promise<never> {
  if (order.payment_url && order.payment_method === "mercadopago" && order.payment_amount_clp === amount) redirect(order.payment_url);
  const origin = publicEnv.siteUrl;
  let pref: { preferenceId: string; initPoint: string };
  try {
    pref = await createMPPreference({
      orderId: order.id,
      orderNumber: order.number,
      items: [{ title: `Pedido #${order.number} · Allister Eyewear`, quantity: 1, unit_price: amount }],
      shipping: 0,
      email: order.guest_email,
      // Vuelve a la página del pedido; el token va en la cookie httpOnly (MP no debe ver la clave del pedido).
      returnUrl: `${origin}/pedido/${order.id}`,
      webhookUrl: `${origin}/api/webhooks/mercadopago`,
    });
  } catch (e) {
    console.error("[mp] crear preferencia", e instanceof Error ? e.message : e);
    redirect(`${back}&pago=error`);
  }
  await createAdminClient().from("orders").update({ payment_method: "mercadopago", payment_id: null, payment_url: pref.initPoint, payment_amount_clp: amount }).eq("id", order.id);
  redirect(pref.initPoint);
}
