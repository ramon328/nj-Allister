// Correos al cliente según el estado del pedido.
import type { MailBrand, MailTemplateOverrides, OrderMailData, OrderMailKind, RenderedMail } from "../types";
import { defaultTemplateCopy } from "./copy";
import { addressLines, dateTime, esc, itemCount, money, prettyPhone, resolveCopy, waHref } from "./helpers";
import {
  C,
  FONT,
  MONO,
  button,
  deliveryAndPayment,
  divider,
  footer,
  header,
  headline,
  itemsList,
  note,
  row,
  sectionTitle,
  shell,
  totals,
  tracker,
} from "./layout";

const STEP_INDEX: Record<Exclude<OrderMailKind, "cancelled">, number> = {
  received: 0,
  paid: 1,
  preparing: 2,
  shipped: 3,
  delivered: 4,
};

const STEP_LABELS = ["Recibido", "Pagado", "Preparando", "Enviado", "Entregado"];

const CARE_TIPS = [
  "Límpialos con su paño de microfibra; si hace falta, con agua tibia y jabón neutro. Evita papel, ropa o alcohol.",
  "Sácatelos y póntelos con las dos manos para que el marco no se abra con el tiempo.",
  "Guárdalos en su estuche y nunca los apoyes con los cristales hacia abajo.",
  "No los dejes al sol dentro del auto: el calor deforma el marco y daña los tratamientos.",
];

export function preheaderFor(kind: OrderMailKind, data: OrderMailData): string {
  switch (kind) {
    case "received":
      return `Completa el pago de ${money(data.totalClp)} dentro de 48 horas para confirmar tu compra.`;
    case "paid":
      return "Ya recibimos tu pago. Te avisaremos cuando tu pedido salga.";
    case "preparing":
      return "Tus lentes se están revisando y empacando con cuidado.";
    case "shipped":
      return data.tracking ? `Código de seguimiento: ${data.tracking}` : "Tus lentes ya salieron rumbo a ti.";
    case "delivered":
      return "Consejos para cuidar tus lentes y que te duren años.";
    case "cancelled":
      return "Si quieres retomarlo, estamos para ayudarte.";
  }
}

export function paymentText(kind: OrderMailKind, data: OrderMailData): string {
  if (kind === "received") return data.paymentLabel ? `${data.paymentLabel} · pendiente de pago` : "Pendiente de pago";
  if (kind === "cancelled") return data.paymentLabel ?? "Sin pago registrado";
  return data.paymentLabel ? `${data.paymentLabel} · pagado` : "Pagado";
}

type Cta = { href: string; label: string; textLabel: string };

export function ctaFor(kind: OrderMailKind, data: OrderMailData, brand: MailBrand): Cta {
  switch (kind) {
    case "received":
      return { href: data.orderUrl, label: "Pagar ahora", textLabel: "Pagar ahora" };
    case "shipped":
      return { href: data.orderUrl, label: "Seguir mi pedido", textLabel: "Seguir mi pedido" };
    case "delivered":
      return brand.instagramUrl
        ? { href: brand.instagramUrl, label: "Síguenos en Instagram", textLabel: "Síguenos en Instagram" }
        : { href: data.orderUrl, label: "Ver mi pedido", textLabel: "Ver mi pedido" };
    case "cancelled":
      return { href: brand.siteUrl, label: "Volver a la tienda", textLabel: "Volver a la tienda" };
    default:
      return { href: data.orderUrl, label: "Ver mi pedido", textLabel: "Ver mi pedido" };
  }
}

/** Bloque propio de cada estado, bajo la introducción. */
function statusBlock(kind: OrderMailKind, data: OrderMailData, cta: Cta): string {
  const btn = button({ href: cta.href, label: cta.label, variant: kind === "delivered" ? "outline" : "dark" });
  switch (kind) {
    case "received":
      return row(
        `${btn}
<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>
${note(
  `<strong style="color:${C.ink};">Reservamos tu pedido por 48 horas.</strong> Si el pago no se completa en ese plazo, el pedido se cancela automáticamente y los lentes vuelven a quedar disponibles.`,
)}`,
        "28px 48px 0",
      );
    case "shipped": {
      const trackingBox = data.tracking
        ? note(
            `<div style="font-size:13px;line-height:18px;color:${C.ink3};">Código de seguimiento</div>
<div class="track" style="padding-top:6px;font-family:${MONO};font-size:24px;line-height:32px;font-weight:600;letter-spacing:0.08em;color:${C.ink};word-break:break-all;">${esc(data.tracking)}</div>
<div style="padding-top:6px;font-size:13px;line-height:20px;color:${C.ink3};">Ingrésalo en el sitio del courier para ver el recorrido de tu paquete.</div>`,
            "22px 24px",
          )
        : note("Si necesitas el código de seguimiento, respóndenos este correo y te lo enviamos.");
      return row(`${trackingBox}<div style="height:24px;line-height:24px;font-size:0;">&nbsp;</div>${btn}`, "28px 48px 0");
    }
    default:
      return row(btn, "28px 48px 0");
  }
}

function careBlock(brand: MailBrand): string {
  const tips = CARE_TIPS.map(
    (t) => `<tr>
<td width="18" valign="top" style="padding-top:9px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="6" height="6" bgcolor="${C.accent}" style="width:6px;height:6px;font-size:0;line-height:0;background-color:${C.accent};border-radius:6px;">&nbsp;</td></tr></table></td>
<td style="padding:0 0 12px;font-family:${FONT};font-size:14px;line-height:23px;color:${C.ink2};">${esc(t)}</td>
</tr>`,
  ).join("");
  const review = brand.instagramUrl
    ? "¿Qué te parecieron? Respóndenos este correo con tu opinión o etiquétanos en Instagram: nos encanta ver cómo los luces."
    : "¿Qué te parecieron? Respóndenos este correo con tu opinión; la leemos con atención.";
  return `${divider()}${row(
    `${sectionTitle("Para que te duren años")}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;">${tips}</table>
<div style="height:8px;line-height:8px;font-size:0;">&nbsp;</div>
${note(esc(review))}`,
  )}`;
}

function legalLine(brand: MailBrand, data: OrderMailData): string {
  const year = new Date(data.createdAt).getFullYear() || new Date().getFullYear();
  return `Recibes este correo porque hiciste un pedido en ${esc(brand.storeName)}.<br>Es un mensaje sobre tu compra, no publicidad. &copy; ${year} ${esc(brand.storeName)}`;
}

function renderText(kind: OrderMailKind, data: OrderMailData, brand: MailBrand, heading: string, intro: string, cta: Cta): string {
  const L: string[] = [];
  L.push(brand.storeName.toUpperCase(), `Pedido N.º ${data.number} · ${dateTime(data.createdAt)}`, "", heading, "", intro, "");
  if (kind !== "cancelled") {
    const cur = STEP_INDEX[kind];
    L.push(`Estado: ${STEP_LABELS.map((s, i) => (i === cur ? `[${s}]` : s)).join(" → ")}`, "");
  }
  if (kind === "received") {
    L.push(`${cta.textLabel}: ${data.orderUrl}`, "Reservamos tu pedido por 48 horas. Si el pago no se completa en ese plazo, el pedido se cancela automáticamente.", "");
  } else if (kind === "shipped") {
    if (data.tracking) L.push(`Código de seguimiento: ${data.tracking}`);
    L.push(`${cta.textLabel}: ${cta.href}`, "");
  } else {
    L.push(`${cta.textLabel}: ${cta.href}`, "");
  }
  L.push(`TU PEDIDO (${itemCount(data)} ${itemCount(data) === 1 ? "producto" : "productos"})`);
  for (const it of data.items) {
    const meta = it.variantLabel ? ` (${it.variantLabel})` : "";
    L.push(`- ${it.name}${meta} × ${it.quantity}: ${money(it.unitPriceClp * it.quantity)}`);
  }
  L.push("", `Subtotal: ${money(data.subtotalClp)}`);
  if (data.discountClp > 0) L.push(`Descuento${data.discountLabel ? ` (${data.discountLabel})` : ""}: − ${money(data.discountClp)}`);
  L.push(`Despacho: ${data.shippingClp > 0 ? money(data.shippingClp) : "Gratis"}`, `Total: ${money(data.totalClp)}`, "");
  const addr = addressLines(data.address);
  L.push("DESPACHO A", data.customerName, ...(addr.length ? addr : ["Por coordinar contigo"]), "");
  L.push("PAGO", paymentText(kind, data), "");
  if (kind === "delivered") {
    L.push("PARA QUE TE DUREN AÑOS", ...CARE_TIPS.map((t) => `- ${t}`), "");
    L.push("¿Qué te parecieron? Respóndenos este correo con tu opinión.");
    if (brand.instagramUrl) L.push(`Instagram: ${brand.instagramUrl}`);
    L.push("");
  }
  L.push("¿DUDAS CON TU PEDIDO?");
  if (brand.whatsapp) L.push(`WhatsApp ${prettyPhone(brand.whatsapp)}: ${waHref(brand.whatsapp)}`);
  if (brand.replyTo) L.push(`Correo: ${brand.replyTo}`);
  if (brand.instagramUrl && kind !== "delivered") L.push(`Instagram: ${brand.instagramUrl}`);
  if (brand.address) L.push(`${brand.storeName} · ${brand.address}`);
  L.push("", `${brand.storeName} · ${brand.siteUrl}`);
  return L.join("\n");
}

export function renderOrderEmail(
  kind: OrderMailKind,
  data: OrderMailData,
  brand: MailBrand,
  overrides?: MailTemplateOverrides,
): RenderedMail {
  const copy = resolveCopy(defaultTemplateCopy[kind], data, overrides);
  const cta = ctaFor(kind, data, brand);
  const count = itemCount(data);

  const body = [
    header(brand, `Pedido N.º ${data.number}`, dateTime(data.createdAt)),
    headline(copy.heading, copy.intro),
    statusBlock(kind, data, cta),
    kind === "cancelled" ? "" : tracker(STEP_INDEX[kind]),
    divider("40px 48px 32px"),
    row(
      `${sectionTitle(kind === "cancelled" ? "Pedido cancelado" : "Tu pedido", `${count} ${count === 1 ? "producto" : "productos"}`)}
${itemsList(data.items)}
${totals(data)}`,
    ),
    divider(),
    row(deliveryAndPayment(data, paymentText(kind, data))),
    kind === "delivered" ? careBlock(brand) : "",
    `<div style="height:44px;line-height:44px;font-size:0;">&nbsp;</div>`,
  ].join("\n");

  const html = shell({
    title: copy.subject,
    preheader: preheaderFor(kind, data),
    body,
    footer: footer(brand, legalLine(brand, data)),
  });

  return { subject: copy.subject, html, text: renderText(kind, data, brand, copy.heading, copy.intro, cta) };
}
