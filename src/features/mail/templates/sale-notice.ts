// Aviso interno de venta para el equipo: compacto y operativo.
import type { MailBrand, MailTemplateOverrides, OrderMailData, RenderedMail } from "../types";
import { defaultTemplateCopy } from "./copy";
import { addressLines, dateTime, esc, itemCount, money, resolveCopy, safeUrl, telHref, waHref } from "./helpers";
import { C, FONT, button, divider, header, itemsList, row, sectionTitle, shell } from "./layout";

const label = (t: string) => `<div style="font-family:${FONT};font-size:13px;line-height:18px;font-weight:600;color:${C.ink};">${esc(t)}</div>`;
const link = (href: string, text: string) =>
  `<a href="${safeUrl(href)}" style="color:${C.ink};text-decoration:underline;text-decoration-color:${C.accent};text-underline-offset:3px;">${esc(text)}</a>`;

export function renderSaleNotice(data: OrderMailData, brand: MailBrand, overrides?: MailTemplateOverrides): RenderedMail {
  const copy = resolveCopy(defaultTemplateCopy.sale_notice, data, overrides);
  const count = itemCount(data);
  const addr = addressLines(data.address);
  const shipping = data.shippingClp > 0 ? `Despacho ${money(data.shippingClp)}` : "Despacho gratis";
  const summary = [`${count} ${count === 1 ? "producto" : "productos"}`, shipping]
    .concat(data.discountClp > 0 ? [`Descuento ${money(data.discountClp)}${data.discountLabel ? ` (${data.discountLabel})` : ""}`] : [])
    .join(" · ");

  const phoneDigits = data.customerPhone?.replace(/\D/g, "") ?? "";
  const contact = [
    `<div style="font-size:16px;line-height:24px;font-weight:600;color:${C.ink};">${esc(data.customerName)}</div>`,
    `<div style="padding-top:4px;">${link(`mailto:${data.customerEmail}`, data.customerEmail)}</div>`,
    data.customerPhone
      ? `<div style="padding-top:4px;">${link(telHref(data.customerPhone), data.customerPhone)}${
          phoneDigits.length >= 8 ? `<span style="color:${C.ink4};">&nbsp;&nbsp;&middot;&nbsp;&nbsp;</span>${link(waHref(phoneDigits), "WhatsApp")}` : ""
        }</div>`
      : "",
  ].join("");

  const col = (title: string, inner: string, first: boolean) =>
    `<td width="50%" valign="top" class="stack${first ? "" : " stack-gap"}" style="padding:${first ? "0 16px 0 0" : "0 0 0 16px"};font-family:${FONT};font-size:14px;line-height:22px;color:${C.ink3};">${label(title)}<div style="padding-top:6px;">${inner}</div></td>`;

  const body = [
    header(brand, `Venta N.º ${data.number}`, dateTime(data.createdAt)),
    row(
      `<h1 class="h1" style="margin:0;font-family:${FONT};font-size:28px;line-height:34px;font-weight:500;letter-spacing:-0.02em;color:${C.ink};">${esc(copy.heading)}</h1>
<p style="margin:10px 0 0;font-family:${FONT};font-size:15px;line-height:24px;color:${C.ink3};">${esc(copy.intro)}</p>`,
      "40px 48px 0",
    ),
    row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.ink}" style="background-color:${C.ink};border-radius:20px;padding:26px 28px;font-family:${FONT};">
<div style="font-size:13px;line-height:18px;color:${C.creamOnInk};">Total de la venta</div>
<div class="total" style="padding-top:4px;font-size:44px;line-height:50px;font-weight:600;letter-spacing:-0.03em;color:${C.cream};font-variant-numeric:tabular-nums;">${esc(money(data.totalClp))}</div>
<div style="padding-top:8px;font-size:13px;line-height:20px;color:${C.creamOnInk};">${esc(summary)}</div>
</td></tr></table>`,
      "24px 48px 0",
    ),
    row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
${col("Cliente", contact, true)}
${col("Despacho a", addr.length ? addr.map(esc).join("<br>") : "Sin dirección (coordinar)", false)}
</tr></table>`,
      "28px 48px 0",
    ),
    divider("28px 48px 24px"),
    row(`${sectionTitle("Productos", `${count} en total`)}${itemsList(data.items, { withSku: true, size: 56 })}`),
    divider("28px 48px 24px"),
    row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" class="stack" style="font-family:${FONT};font-size:14px;line-height:22px;color:${C.ink3};">${label("Pago")}<div style="padding-top:4px;">${esc(data.paymentLabel ?? "Sin detalle")}</div></td>
<td valign="middle" align="right" class="stack stack-gap">${button({ href: data.adminUrl, label: "Abrir en el panel" })}</td>
</tr></table>`,
    ),
    `<div style="height:36px;line-height:36px;font-size:0;">&nbsp;</div>`,
  ].join("\n");

  const footerRow = `<tr><td align="center" style="padding:22px 24px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.ink4};text-align:center;">Aviso interno de ${esc(brand.storeName)}. No lo reenvíes al cliente.</td></tr>`;

  const html = shell({
    title: copy.subject,
    preheader: `${money(data.totalClp)} · ${data.customerName} · ${summary}`,
    body,
    footer: footerRow,
  });

  const T: string[] = [
    `${copy.heading.toUpperCase()} · N.º ${data.number}`,
    dateTime(data.createdAt),
    "",
    copy.intro,
    "",
    `TOTAL: ${money(data.totalClp)}`,
    summary,
    "",
    "CLIENTE",
    data.customerName,
    data.customerEmail,
    ...(data.customerPhone ? [data.customerPhone] : []),
    "",
    "PRODUCTOS",
    ...data.items.map(
      (it) => `- ${it.quantity} × ${it.name}${it.variantLabel ? ` (${it.variantLabel})` : ""}${it.sku ? ` [SKU ${it.sku}]` : ""}: ${money(it.unitPriceClp * it.quantity)}`,
    ),
    "",
    `Subtotal: ${money(data.subtotalClp)}`,
    ...(data.discountClp > 0 ? [`Descuento${data.discountLabel ? ` (${data.discountLabel})` : ""}: − ${money(data.discountClp)}`] : []),
    `Despacho: ${data.shippingClp > 0 ? money(data.shippingClp) : "Gratis"}`,
    "",
    "DESPACHO A",
    ...(addr.length ? addr : ["Sin dirección (coordinar)"]),
    "",
    "PAGO",
    data.paymentLabel ?? "Sin detalle",
    "",
    `Abrir en el panel: ${data.adminUrl}`,
  ];

  return { subject: copy.subject, html, text: T.join("\n") };
}
