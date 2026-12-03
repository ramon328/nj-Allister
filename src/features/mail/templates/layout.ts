// Piezas HTML compartidas por todas las plantillas. Diseño "email-safe":
// tablas, estilos inline, bgcolor en celdas, sin flex/grid ni imágenes de fondo.
import type { MailBrand, MailItem, OrderMailData } from "../types";
import { addressLines, esc, money, prettyPhone, safeUrl, waHref } from "./helpers";

export const C = {
  cream: "#f4efe7",
  cream2: "#ebe4d8",
  paper: "#fbf8f3",
  ink: "#151311",
  ink2: "#2a2622",
  ink3: "#5e5750",
  ink4: "#736b62",
  line: "#e3dacd",
  accent: "#b8874a",
  accentInk: "#8f652f",
  creamOnInk: "#cfc6b8",
} as const;

export const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
export const MONO = "'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";

const PREHEADER_PAD = "&#8199;&#65279;&#847;".repeat(60);

type ShellInput = { title: string; preheader: string; body: string; footer: string };

/** Documento completo: head con resets + media query móvil, preheader oculto y contenedor de 600px. */
export function shell({ title, preheader, body, footer }: ShellInput): string {
  return `<!doctype html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${esc(title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
:root{color-scheme:light only;supported-color-schemes:light only}
body{margin:0;padding:0;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt}
img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
u+#body a{color:inherit;text-decoration:none}
@media only screen and (max-width:620px){
.outer{padding:16px 10px 28px!important}
.px{padding-left:24px!important;padding-right:24px!important}
.stack{display:block!important;width:100%!important;max-width:100%!important;padding-left:0!important;padding-right:0!important}
.links a{display:block!important;padding:3px 0!important}
.sep{display:none!important}
.stack-gap{padding-top:22px!important}
.h1{font-size:28px!important;line-height:33px!important}
.total{font-size:36px!important;line-height:40px!important}
.step{font-size:10px!important;letter-spacing:0!important}
.thumb,.thumb img{width:64px!important;height:64px!important}
.track{font-size:19px!important;letter-spacing:.06em!important}
.btn-full{width:100%!important}
}
</style>
</head>
<body id="body" style="margin:0;padding:0;background-color:${C.cream};" bgcolor="${C.cream}">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.cream};opacity:0;">${esc(preheader)}${PREHEADER_PAD}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.cream}" style="background-color:${C.cream};">
<tr><td align="center" class="outer" style="padding:36px 16px 40px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border-collapse:separate;">
<tr><td bgcolor="${C.paper}" style="background-color:${C.paper};border-radius:24px;border:1px solid ${C.line};">
${body}
</td></tr>
${footer}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** Fila con padding lateral estándar del cuerpo. */
export const row = (inner: string, pad = "0 48px", extra = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="px" style="padding:${pad};${extra}">${inner}</td></tr></table>`;

export const divider = (pad = "32px 48px") =>
  row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="1" bgcolor="${C.line}" style="height:1px;line-height:1px;font-size:0;background-color:${C.line};">&nbsp;</td></tr></table>`,
    pad,
  );

/** Encabezado: logo a la izquierda, N.º y fecha a la derecha. */
export function header(brand: MailBrand, metaTop: string, metaBottom: string): string {
  return row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding:0;"><a href="${safeUrl(brand.siteUrl)}" target="_blank" style="text-decoration:none;"><img src="${safeUrl(brand.logoUrl)}" width="128" height="41" alt="${esc(brand.storeName)}" style="display:block;width:128px;height:41px;border:0;color:${C.ink};font-family:${FONT};font-size:18px;font-weight:600;"></a></td>
<td valign="middle" align="right" style="font-family:${FONT};text-align:right;">
<div style="font-size:13px;line-height:18px;color:${C.ink};font-weight:600;font-variant-numeric:tabular-nums;">${esc(metaTop)}</div>
<div style="font-size:12px;line-height:18px;color:${C.ink4};">${esc(metaBottom)}</div>
</td></tr></table>`,
    "36px 48px 0",
  );
}

export function headline(heading: string, intro: string): string {
  return row(
    `<h1 class="h1" style="margin:0;font-family:${FONT};font-size:34px;line-height:40px;font-weight:500;letter-spacing:-0.025em;color:${C.ink};">${esc(heading)}</h1>
<p style="margin:16px 0 0;font-family:${FONT};font-size:16px;line-height:26px;color:${C.ink3};max-width:460px;">${esc(intro)}</p>`,
    "44px 48px 0",
  );
}

type ButtonInput = { href: string; label: string; variant?: "dark" | "gold" | "outline" };

/** Botón "bulletproof": celda con bgcolor + link con padding. Píldora en clientes modernos, rectángulo limpio en Outlook. */
export function button({ href, label, variant = "dark" }: ButtonInput): string {
  const bg = variant === "dark" ? C.ink : variant === "gold" ? C.accent : C.paper;
  const fg = variant === "outline" ? C.ink : variant === "gold" ? C.ink : C.cream;
  const border = variant === "outline" ? `border:1px solid ${C.ink};` : `border:1px solid ${bg};`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn-full" style="border-collapse:separate;">
<tr><td align="center" bgcolor="${bg}" style="background-color:${bg};border-radius:999px;${border}mso-padding-alt:15px 34px;">
<a href="${safeUrl(href)}" target="_blank" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;letter-spacing:-0.005em;color:${fg};text-decoration:none;border-radius:999px;">${esc(label)}&nbsp;&nbsp;&rarr;</a>
</td></tr></table>`;
}

const STEPS = ["Recibido", "Pagado", "Preparando", "Enviado", "Entregado"] as const;

/** Seguimiento de 5 pasos: barra segmentada (celdas con bgcolor) + etiquetas. `current` es 0..4. */
export function tracker(current: number): string {
  const seg = (i: number) => (i < current ? C.ink : i === current ? C.accent : C.line);
  const cells = STEPS.map((_, i) => {
    const gap = i < STEPS.length - 1 ? "padding-right:4px;" : "";
    return `<td width="20%" style="${gap}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="4" bgcolor="${seg(i)}" style="height:4px;line-height:4px;font-size:0;background-color:${seg(i)};border-radius:4px;">&nbsp;</td></tr></table></td>`;
  }).join("");
  const labels = STEPS.map((label, i) => {
    const color = i === current ? C.ink : i < current ? C.ink3 : C.ink4;
    const weight = i === current ? "700" : "400";
    return `<td width="20%" valign="top" class="step" style="padding:10px 4px 0 0;font-family:${FONT};font-size:12px;line-height:16px;color:${color};font-weight:${weight};">${label}</td>`;
  }).join("");
  return row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" aria-label="Estado: ${STEPS[current] ?? ""}"><tr>${cells}</tr><tr>${labels}</tr></table>`,
    "36px 48px 0",
  );
}

export const sectionTitle = (text: string, right = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${FONT};font-size:18px;line-height:24px;font-weight:600;letter-spacing:-0.01em;color:${C.ink};">${esc(text)}</td>
${right ? `<td align="right" style="font-family:${FONT};font-size:13px;line-height:24px;color:${C.ink4};">${esc(right)}</td>` : ""}
</tr></table>`;

function thumb(item: MailItem, size: number): string {
  const inner = item.imageUrl
    ? `<img src="${safeUrl(item.imageUrl)}" width="${size}" height="${size}" alt="${esc(item.name)}" style="display:block;width:${size}px;height:${size}px;border:0;border-radius:14px;object-fit:cover;background-color:${C.cream2};font-family:${FONT};font-size:11px;color:${C.ink4};">`
    : `<table role="presentation" width="${size}" cellpadding="0" cellspacing="0" border="0"><tr><td width="${size}" height="${size}" align="center" bgcolor="${C.cream2}" style="width:${size}px;height:${size}px;background-color:${C.cream2};border-radius:14px;font-size:0;line-height:0;">&nbsp;</td></tr></table>`;
  return `<td width="${size}" valign="top" class="thumb" style="width:${size}px;">${inner}</td>`;
}

/** Lista de productos. `withSku` para el aviso interno. */
export function itemsList(items: MailItem[], opts: { withSku?: boolean; size?: number } = {}): string {
  const size = opts.size ?? 80;
  return items
    .map((it, i) => {
      const meta = it.variantLabel ?? "";
      const sku = opts.withSku
        ? `<div style="font-size:12px;line-height:18px;color:${C.ink2};padding-top:2px;font-family:${MONO};letter-spacing:0.02em;">SKU ${esc(it.sku ?? "sin SKU")}</div>`
        : "";
      const lineTotal = it.unitPriceClp * it.quantity;
      const unit = it.quantity > 1 ? `<div style="font-size:12px;line-height:18px;color:${C.ink4};">${esc(money(it.unitPriceClp))} c/u</div>` : "";
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:${i === 0 ? 20 : 16}px;"><tr>
${thumb(it, size)}
<td valign="middle" style="padding:0 12px 0 16px;font-family:${FONT};">
<div style="font-size:15px;line-height:21px;font-weight:600;color:${C.ink};">${esc(it.name)}</div>
${meta ? `<div style="font-size:13px;line-height:19px;color:${C.ink3};padding-top:2px;">${esc(meta)}</div>` : ""}${sku}
<div style="font-size:13px;line-height:19px;color:${C.ink4};padding-top:2px;">Cantidad: ${esc(it.quantity)}</div>
</td>
<td valign="middle" align="right" style="font-family:${FONT};white-space:nowrap;text-align:right;">
<div style="font-size:15px;line-height:21px;font-weight:600;color:${C.ink};font-variant-numeric:tabular-nums;">${esc(money(lineTotal))}</div>${unit}
</td></tr></table>`;
    })
    .join("");
}

const totalLine = (label: string, value: string, color: string = C.ink2) =>
  `<tr><td style="padding:5px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${C.ink3};">${esc(label)}</td><td align="right" style="padding:5px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${color};font-variant-numeric:tabular-nums;">${esc(value)}</td></tr>`;

export function totals(data: OrderMailData): string {
  const rows = [
    totalLine("Subtotal", money(data.subtotalClp)),
    data.discountClp > 0 ? totalLine(data.discountLabel ? `Descuento · ${data.discountLabel}` : "Descuento", `− ${money(data.discountClp)}`, C.accentInk) : "",
    totalLine("Despacho", data.shippingClp > 0 ? money(data.shippingClp) : "Gratis", data.shippingClp > 0 ? C.ink2 : C.accentInk),
  ].join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;">
<tr><td colspan="2" height="1" bgcolor="${C.line}" style="height:1px;line-height:1px;font-size:0;background-color:${C.line};">&nbsp;</td></tr>
<tr><td colspan="2" height="14" style="height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr>
${rows}
<tr><td colspan="2" height="14" style="height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr>
<tr><td colspan="2" height="1" bgcolor="${C.line}" style="height:1px;line-height:1px;font-size:0;background-color:${C.line};">&nbsp;</td></tr>
<tr>
<td style="padding-top:16px;font-family:${FONT};font-size:16px;line-height:22px;font-weight:600;color:${C.ink};">Total</td>
<td align="right" style="padding-top:16px;font-family:${FONT};font-size:24px;line-height:28px;font-weight:600;letter-spacing:-0.02em;color:${C.ink};font-variant-numeric:tabular-nums;">${esc(money(data.totalClp))}</td>
</tr></table>`;
}

const infoCol = (title: string, body: string, first: boolean) =>
  `<td width="50%" valign="top" class="stack${first ? "" : " stack-gap"}" style="padding:${first ? "0 16px 0 0" : "0 0 0 16px"};font-family:${FONT};">
<div style="font-size:13px;line-height:18px;font-weight:600;color:${C.ink};">${esc(title)}</div>
<div style="padding-top:6px;font-size:14px;line-height:22px;color:${C.ink3};">${body}</div>
</td>`;

/** Despacho + pago en dos columnas (se apilan en móvil). */
export function deliveryAndPayment(data: OrderMailData, paymentText: string): string {
  const lines = addressLines(data.address);
  const addr = lines.length ? lines.map(esc).join("<br>") : "Por coordinar contigo";
  const who = `<span style="color:${C.ink2};">${esc(data.customerName)}</span><br>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
${infoCol("Despacho a", who + addr, true)}
${infoCol("Pago", esc(paymentText), false)}
</tr></table>`;
}

/** Bloque destacado sobre crema (sin borde lateral). */
export const note = (inner: string, pad = "18px 20px") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.cream}" style="background-color:${C.cream};border-radius:16px;padding:${pad};font-family:${FONT};font-size:14px;line-height:22px;color:${C.ink2};">${inner}</td></tr></table>`;

/** Pie: tarjeta tinta con ayuda + línea legal. */
export function footer(brand: MailBrand, legal: string): string {
  const links: string[] = [];
  if (brand.whatsapp) {
    links.push(
      `<a href="${safeUrl(waHref(brand.whatsapp))}" target="_blank" style="color:${C.cream};text-decoration:none;font-weight:600;white-space:nowrap;">WhatsApp ${esc(prettyPhone(brand.whatsapp))}</a>`,
    );
  }
  if (brand.replyTo) {
    links.push(`<a href="${safeUrl(`mailto:${brand.replyTo}`)}" style="color:${C.cream};text-decoration:none;font-weight:600;">${esc(brand.replyTo)}</a>`);
  }
  if (brand.instagramUrl) {
    links.push(`<a href="${safeUrl(brand.instagramUrl)}" target="_blank" style="color:${C.cream};text-decoration:none;font-weight:600;">Instagram</a>`);
  }
  const sep = `<span class="sep" style="color:${C.accent};">&nbsp;&nbsp;&middot;&nbsp;&nbsp;</span>`;
  const helpText = brand.replyTo ? "Responde este correo o escríbenos; te ayudamos con gusto." : "Escríbenos; te ayudamos con gusto.";
  return `<tr><td height="12" style="height:12px;line-height:12px;font-size:0;">&nbsp;</td></tr>
<tr><td bgcolor="${C.ink}" class="px" style="background-color:${C.ink};border-radius:24px;padding:32px 48px;font-family:${FONT};">
<div style="font-size:18px;line-height:24px;font-weight:500;letter-spacing:-0.01em;color:${C.cream};">¿Dudas con tu pedido?</div>
<div style="padding-top:6px;font-size:14px;line-height:22px;color:${C.creamOnInk};">${esc(helpText)}</div>
${links.length ? `<div class="links" style="padding-top:18px;font-size:14px;line-height:24px;color:${C.cream};">${links.join(sep)}</div>` : ""}
${brand.address ? `<div style="padding-top:18px;font-size:13px;line-height:20px;color:${C.creamOnInk};">${esc(brand.storeName)} &middot; ${esc(brand.address)}</div>` : ""}
</td></tr>
<tr><td align="center" style="padding:22px 24px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.ink4};text-align:center;">${legal}</td></tr>`;
}
