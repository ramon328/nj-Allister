import { createEvent, normalizeChilePhone, splitName, type KlaviyoConfig, type KlaviyoEvent, type KlaviyoJson } from "@/lib/klaviyo";
import type { MailBrand, MailProvider, MailTemplateOverrides, OrderMailData, OrderMailKind } from "@/features/mail/types";
import { defaultTemplateCopy } from "@/features/mail/templates/copy";
import { addressLines, dateTime, itemCount, money, prettyPhone, resolveCopy, waHref } from "@/features/mail/templates/helpers";
import { ctaFor, paymentText, preheaderFor } from "@/features/mail/templates/order";

/* Correos al cliente vía Klaviyo. Klaviyo no tiene API para "enviar este HTML": la tienda registra un evento
   por estado del pedido y un Flow (creado con `npm run klaviyo:setup`) envía el correo con su plantilla.
   El evento lleva TODO lo que la plantilla necesita, ya formateado (CLP, dirección, textos del panel).
   Lógica pura + enrutamiento con respaldo Gmail: sin base de datos, se prueba con fetch simulado. */

/** Métricas (nombres exactos) que disparan los Flows. scripts/klaviyo-setup.mjs usa los mismos. */
export const ORDER_STATUS_METRIC: Record<OrderMailKind, string> = {
  received: "Allister Pedido Recibido",
  paid: "Allister Pago Confirmado",
  preparing: "Allister Pedido Preparando",
  shipped: "Allister Pedido Enviado",
  delivered: "Allister Pedido Entregado",
  cancelled: "Allister Pedido Cancelado",
};

/** Evento del estado del pedido con los datos de la plantilla. `unique_id` por pedido+estado (Klaviyo deduplica). */
export function buildStatusEvent(kind: OrderMailKind, data: OrderMailData, brand: MailBrand, overrides?: MailTemplateOverrides, now = new Date()): KlaviyoEvent {
  const copy = resolveCopy(defaultTemplateCopy[kind], data, overrides);
  const cta = ctaFor(kind, data, brand);
  const count = itemCount(data);
  const lines = addressLines(data.address);
  const items: KlaviyoJson[] = data.items.map((i) => ({
    Name: i.name,
    Sku: i.sku,
    Variant: i.variantLabel,
    Quantity: i.quantity,
    UnitPrice: money(i.unitPriceClp),
    LineTotal: money(i.unitPriceClp * i.quantity),
    ShowUnitPrice: i.quantity > 1,
    ImageUrl: i.imageUrl,
    ProductUrl: i.productUrl ?? null,
  }));
  const phone = normalizeChilePhone(data.customerPhone);
  const year = new Date(data.createdAt).getFullYear() || now.getFullYear();
  return {
    metric: ORDER_STATUS_METRIC[kind],
    profile: { email: data.customerEmail, ...splitName(data.customerName), ...(phone ? { phone_number: phone } : {}) },
    value: data.totalClp,
    uniqueId: `allister-${kind}-${data.orderId}`,
    time: now.toISOString(),
    properties: {
      Status: kind,
      OrderNumber: data.number,
      OrderDate: dateTime(data.createdAt),
      CustomerName: data.customerName,
      FirstName: splitName(data.customerName).first_name ?? "",
      Subject: copy.subject,
      Heading: copy.heading,
      Intro: copy.intro,
      Preheader: preheaderFor(kind, data),
      Items: items,
      ItemCount: count,
      ItemCountLabel: `${count} ${count === 1 ? "producto" : "productos"}`,
      Subtotal: money(data.subtotalClp),
      Discount: data.discountClp > 0 ? money(data.discountClp) : null,
      DiscountLabel: data.discountClp > 0 ? (data.discountLabel ? `Descuento · ${data.discountLabel}` : "Descuento") : null,
      Shipping: data.shippingClp > 0 ? money(data.shippingClp) : "Gratis",
      ShippingIsFree: data.shippingClp <= 0,
      Total: money(data.totalClp),
      TotalClp: data.totalClp,
      AddressLines: lines,
      Address: lines.length ? lines.join(", ") : "Por coordinar contigo",
      Tracking: data.tracking,
      PaymentLabel: data.paymentLabel,
      PaymentText: paymentText(kind, data),
      // Link personal del cliente (pagar/seguir): lleva su token. Solo viaja a Klaviyo para este correo.
      OrderUrl: data.orderUrl,
      CtaUrl: cta.href,
      CtaLabel: cta.label,
      Whatsapp: brand.whatsapp,
      WhatsappUrl: brand.whatsapp ? waHref(brand.whatsapp) : null,
      WhatsappLabel: brand.whatsapp ? prettyPhone(brand.whatsapp) : null,
      ReplyTo: brand.replyTo,
      InstagramUrl: brand.instagramUrl,
      StoreName: brand.storeName,
      StoreAddress: brand.address,
      SiteUrl: brand.siteUrl,
      LogoUrl: brand.logoUrl,
      Year: year,
    },
  };
}

export type OrderMailRoute = "gmail" | "klaviyo" | "gmail-fallback";

/**
 * Decide por dónde sale el correo al cliente. Con provider "klaviyo": registra el evento y listo;
 * si Klaviyo no está configurado o el evento falla, vuelve a Gmail (el cliente nunca se queda sin correo).
 * No captura errores de `gmail()` (el llamador ya los registra).
 */
export async function routeOrderMail(opts: {
  provider: MailProvider;
  cfg: KlaviyoConfig | null;
  event: () => KlaviyoEvent;
  gmail: () => Promise<void>;
  onKlaviyoSent?: () => Promise<void>;
  label: string;
}): Promise<OrderMailRoute> {
  if (opts.provider !== "klaviyo") {
    await opts.gmail();
    return "gmail";
  }
  if (!opts.cfg) {
    console.error(`[mail] Klaviyo sin configurar (KLAVIYO_PRIVATE_KEY); se envía por Gmail: ${opts.label}`);
  } else {
    try {
      await createEvent(opts.cfg, opts.event());
      if (opts.onKlaviyoSent) {
        try {
          await opts.onKlaviyoSent();
        } catch (e) {
          console.error("[mail] registro Klaviyo", opts.label, e instanceof Error ? e.message : e);
        }
      }
      return "klaviyo";
    } catch (e) {
      console.error(`[mail] Klaviyo falló; se envía por Gmail: ${opts.label}`, e instanceof Error ? e.message : e);
    }
  }
  await opts.gmail();
  return "gmail-fallback";
}
