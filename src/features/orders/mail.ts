import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { getMailBrand, getMailSettings } from "@/features/mail/settings";
import { alreadySent, deliver, logKlaviyoSent, logSkipped } from "@/features/mail/send";
import { defaultTemplateCopy, renderOrderEmail, renderSaleNotice } from "@/features/mail/templates";
import { resolveCopy } from "@/features/mail/templates/helpers";
import type { MailItem, OrderMailData, OrderMailKind } from "@/features/mail/types";
import { discountLabel } from "@/features/promotions/labels";
import { queueKlaviyoOrderEvents } from "@/features/klaviyo/server";
import { buildStatusEvent, routeOrderMail } from "@/features/klaviyo/transactional";
import { klaviyoConfig } from "@/lib/klaviyo";

export type MailKind = OrderMailKind;

const PAYMENT_LABEL: Record<string, string> = { flow: "Flow · Webpay", mercadopago: "Mercado Pago" };

function absoluteUrl(url: string | null): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/")) return `${publicEnv.siteUrl}${url}`;
  return null;
}

/** Carga el pedido con sus productos (y fotos) en el formato de las plantillas. */
export async function loadOrderMailData(orderId: string): Promise<OrderMailData | null> {
  const db = createAdminClient();
  const { data: o } = await db
    .from("orders")
    .select("id, number, created_at, guest_email, guest_name, guest_phone, guest_token, subtotal_clp, discount_clp, shipping_clp, total_clp, tracking, address, payment_method, promo_code, promotion_label")
    .eq("id", orderId)
    .maybeSingle();
  if (!o) return null;
  const { data: rows } = await db.from("order_items").select("product_id, name, sku, variant_label, instructions, quantity, unit_price_clp, image_url, promo_free_units").eq("order_id", orderId);
  const items = rows ?? [];
  // Foto del producto si el ítem no guardó una, y link a su ficha.
  const ids = [...new Set(items.map((i) => i.product_id))];
  const productImg = new Map<string, string | null>();
  const productSlug = new Map<string, string>();
  if (ids.length) {
    const { data: prods } = await db.from("products").select("id, image_url, slug").in("id", ids);
    for (const p of prods ?? []) {
      productImg.set(p.id, p.image_url);
      productSlug.set(p.id, p.slug);
    }
  }
  const mailItems: MailItem[] = items.map((i) => ({
    name: i.name,
    sku: i.sku,
    // Las instrucciones especiales del producto viajan junto a la opción elegida.
    variantLabel: [i.variant_label, i.instructions ? `Instrucciones: ${i.instructions}` : null, i.promo_free_units > 0 ? `${i.promo_free_units} gratis${o.promotion_label ? ` (${o.promotion_label})` : ""}` : null].filter(Boolean).join(" · ") || null,
    quantity: i.quantity,
    unitPriceClp: i.unit_price_clp,
    imageUrl: absoluteUrl(i.image_url ?? productImg.get(i.product_id) ?? null),
    productUrl: productSlug.has(i.product_id) ? `${publicEnv.siteUrl}/lentes/${productSlug.get(i.product_id)}` : null,
  }));
  const a = o.address;
  return {
    orderId: o.id,
    number: o.number,
    createdAt: o.created_at,
    customerName: o.guest_name,
    customerEmail: o.guest_email,
    customerPhone: o.guest_phone || null,
    items: mailItems,
    subtotalClp: o.subtotal_clp,
    discountClp: o.discount_clp,
    discountLabel: discountLabel(o.promotion_label, o.promo_code),
    shippingClp: o.shipping_clp,
    totalClp: o.total_clp,
    address: { street: a?.street ?? null, number: a?.number ?? null, apartment: a?.apartment ?? null, comuna: a?.comuna ?? null, region: a?.region ?? null },
    tracking: o.tracking,
    paymentLabel: o.payment_method ? (PAYMENT_LABEL[o.payment_method] ?? o.payment_method) : null,
    orderUrl: `${publicEnv.siteUrl}/pedido/${o.id}?k=${o.guest_token}`,
    adminUrl: `${publicEnv.siteUrl}/admin/pedidos/${o.id}`,
  };
}

/**
 * Correo al cliente por estado de pedido. Idempotente por (pedido, tipo) vía mail_log.
 * Con /admin/correo → proveedor Klaviyo: registra el evento "Allister Pedido …" y el Flow de Klaviyo envía
 * el correo; si Klaviyo no está configurado o falla, sale por Gmail igual (routeOrderMail).
 * Nunca lanza: un fallo de correo no puede romper pedidos ni pagos.
 */
export async function sendOrderMail(orderId: string, kind: OrderMailKind): Promise<void> {
  await queueKlaviyoOrderEvents(orderId, kind); // marketing (Klaviyo), independiente de la plantilla; no lanza
  try {
    const settings = await getMailSettings();
    if (!settings.enabled[kind]) {
      await logSkipped({ template_key: kind, order_id: orderId, reason: "Plantilla desactivada en /admin/correo." });
      return;
    }
    const data = await loadOrderMailData(orderId);
    if (!data) return;
    const brand = await getMailBrand(settings);
    const idempotencyKey = `pedido-${orderId}-${kind}`;
    if (settings.provider === "klaviyo" && (await alreadySent(idempotencyKey))) return;
    await routeOrderMail({
      provider: settings.provider,
      cfg: klaviyoConfig(),
      event: () => buildStatusEvent(kind, data, brand, settings.overrides[kind]),
      gmail: async () => {
        const mail = renderOrderEmail(kind, data, brand, settings.overrides[kind]);
        await deliver({ settings, templateKey: kind, orderId, to: [data.customerEmail], mail, idempotencyKey });
      },
      onKlaviyoSent: () =>
        logKlaviyoSent({ template_key: kind, order_id: orderId, to_email: data.customerEmail, subject: resolveCopy(defaultTemplateCopy[kind], data, settings.overrides[kind]).subject, idempotency_key: idempotencyKey }),
      label: `pedido ${orderId} ${kind}`,
    });
  } catch (e) {
    console.error("[mail] pedido", orderId, kind, e instanceof Error ? e.message : e);
  }
}

/**
 * Reenvío manual (panel/asistente) de una plantilla al cliente del pedido. Sin clave de idempotencia:
 * el envío automático ya quedó registrado y este se registra aparte como `reenvio:<tipo>`.
 * Respeta la plantilla desactivada. Nunca lanza.
 */
export async function resendOrderMail(orderId: string, kind: OrderMailKind): Promise<{ status: "sent" | "failed" | "skipped" | "duplicate"; message: string }> {
  try {
    const settings = await getMailSettings();
    if (!settings.enabled[kind]) return { status: "skipped", message: "La plantilla está desactivada en /admin/correo." };
    const data = await loadOrderMailData(orderId);
    if (!data) return { status: "failed", message: "Pedido no encontrado." };
    const brand = await getMailBrand(settings);
    const mail = renderOrderEmail(kind, data, brand, settings.overrides[kind]);
    const r = await deliver({ settings, templateKey: `reenvio:${kind}`, orderId, to: [data.customerEmail], mail, idempotencyKey: null });
    if (r.status === "sent") return { status: "sent", message: `Correo reenviado a ${data.customerEmail}${r.provider === "resend" ? " (vía Resend)" : ""}.` };
    if (r.status === "skipped") return { status: "skipped", message: "No hay una cuenta de correo conectada." };
    return { status: r.status, message: `No se pudo enviar: ${r.error ?? "error desconocido"}` };
  } catch (e) {
    console.error("[mail] reenvío", orderId, kind, e instanceof Error ? e.message : e);
    return { status: "failed", message: "No se pudo enviar el correo." };
  }
}

/** Aviso interno de venta a los destinatarios configurados (o MAIL_NOTIFY). */
export async function sendSaleNoticeMail(orderId: string): Promise<void> {
  try {
    const settings = await getMailSettings();
    if (!settings.enabled.sale_notice) {
      await logSkipped({ template_key: "sale_notice", order_id: orderId, reason: "Aviso de venta desactivado en /admin/correo." });
      return;
    }
    const to = settings.notifyEmails.length ? settings.notifyEmails : (process.env.MAIL_NOTIFY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!to.length) {
      await logSkipped({ template_key: "sale_notice", order_id: orderId, reason: "Sin destinatarios para el aviso de venta." });
      return;
    }
    const data = await loadOrderMailData(orderId);
    if (!data) return;
    const brand = await getMailBrand(settings);
    const mail = renderSaleNotice(data, brand, settings.overrides.sale_notice);
    await deliver({ settings, templateKey: "sale_notice", orderId, to, mail, idempotencyKey: `venta-${orderId}` });
  } catch (e) {
    console.error("[mail] aviso venta", orderId, e instanceof Error ? e.message : e);
  }
}
