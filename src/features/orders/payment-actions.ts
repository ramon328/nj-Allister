"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { safeEqualHex } from "@/lib/auth/tokens";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { createFlowPayment, flowCommerceOrder, flowConfigured } from "@/lib/payments/flow";

const input = z.object({ orderId: z.string().uuid(), token: z.string().regex(/^[a-f0-9]{48}$/), acceptedTotal: z.number().int().nonnegative() });

/**
 * Inicia el pago de un pedido pendiente en Flow: crea el cobro, guarda la URL
 * en el pedido y redirige a la pasarela (Webpay, tarjetas, transferencia). `acceptedTotal` es el
 * total que el comprador vio y aceptó; si cambió (envío fijado por el admin),
 * se vuelve al pedido para que lo vea antes de pagar.
 */
export async function startGuestPayment(rawOrderId: string, rawToken: string, rawAcceptedTotal: number): Promise<never> {
  const parsed = input.safeParse({ orderId: rawOrderId, token: rawToken, acceptedTotal: rawAcceptedTotal });
  if (!parsed.success) redirect("/");
  const { orderId, token, acceptedTotal } = parsed.data;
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
  if (!flowConfigured()) redirect(`${back}&pago=sin-configurar`);
  const amount = order.total_clp;
  if (amount !== acceptedTotal) redirect(`${back}&total=cambio`);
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
