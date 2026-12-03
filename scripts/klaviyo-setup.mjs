// Crea en Klaviyo las plantillas y los Flows de los correos de pedido (uno por estado).
// Uso: npm run klaviyo:setup [-- --test-email=tu@correo.cl] [-- --dry-run]
//   KLAVIYO_PRIVATE_KEY desde el entorno o .env.local (scopes: templates:write, flows:write, metrics:read, events:write).
//   --test-email  registra UN evento de ejemplo por cada métrica que aún no existe, a ese perfil de prueba
//                 (Klaviyo crea la métrica con el primer evento y un Flow necesita la métrica para existir).
//                 Se envía ANTES de crear los Flows, así que no dispara ningún correo.
//   --dry-run     no llama a Klaviyo: escribe las plantillas generadas en /tmp/klaviyo-setup/ para revisarlas.
// Idempotente: busca por nombre antes de crear. Las plantillas existentes se ACTUALIZAN (HTML/texto);
// los Flows existentes no se tocan. Los Flows quedan en borrador: nada se envía hasta que los pongas en vivo.
// API: revisión 2026-10-15, donde Create Flow (POST /api/flows, scope flows:write) es estable; límite 1/s y 100 Flows/día.
import { mkdirSync, writeFileSync } from "node:fs";
import { loadEnv } from "./db-migrate.mjs";

const API = "https://a.klaviyo.com/api";
const REVISION = "2026-10-15";
const FROM_EMAIL = "contacto@allister-eyewear.com";
const FROM_LABEL = "Allister Eyewear";
const REPLY_TO = "contacto@allister-eyewear.com";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const testEmail = args.find((a) => a.startsWith("--test-email="))?.slice("--test-email=".length).trim() || null;
const env = { ...loadEnv(), ...process.env };
const KEY = env.KLAVIYO_PRIVATE_KEY?.trim();
if (!KEY && !DRY) {
  console.error("Falta KLAVIYO_PRIVATE_KEY (en el entorno o en .env.local).");
  process.exit(1);
}

/* --------------------------------------------------------------------------------------------- */
/* Estados: mismos nombres de métrica que src/features/klaviyo/transactional.ts                    */
/* y mismos asuntos que src/features/mail/templates/copy.ts ({numero} → event.OrderNumber).        */
/* --------------------------------------------------------------------------------------------- */

const STATUSES = [
  { kind: "received", metric: "Allister Pedido Recibido", label: "Pedido recibido", step: 0, subject: "Recibimos tu pedido N.º {{ event.OrderNumber }} · falta un paso" },
  { kind: "paid", metric: "Allister Pago Confirmado", label: "Pago confirmado", step: 1, subject: "Pago confirmado · pedido N.º {{ event.OrderNumber }}" },
  { kind: "preparing", metric: "Allister Pedido Preparando", label: "Pedido preparando", step: 2, subject: "Estamos preparando tu pedido N.º {{ event.OrderNumber }}" },
  { kind: "shipped", metric: "Allister Pedido Enviado", label: "Pedido enviado", step: 3, subject: "Tu pedido N.º {{ event.OrderNumber }} va en camino" },
  { kind: "delivered", metric: "Allister Pedido Entregado", label: "Pedido entregado", step: 4, subject: "Tu pedido N.º {{ event.OrderNumber }} fue entregado" },
  { kind: "cancelled", metric: "Allister Pedido Cancelado", label: "Pedido cancelado", step: null, subject: "Pedido N.º {{ event.OrderNumber }} cancelado" },
];

const templateName = (s) => `Allister · ${s.label}`;
const flowName = (s) => `Allister · ${s.label} (correo de pedido)`;
const subjectLine = (s) => s.subject;

/* --------------------------------------------------------------------------------------------- */
/* Plantillas: port de src/features/mail/templates (layout.ts + order.ts) a sintaxis Django.        */
/* Mismos colores, tipografía, logo y estructura email-safe (tablas + estilos inline).              */
/* --------------------------------------------------------------------------------------------- */

const C = {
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
};
const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
const STEPS = ["Recibido", "Pagado", "Preparando", "Enviado", "Entregado"];
const CARE_TIPS = [
  "Límpialos con su paño de microfibra; si hace falta, con agua tibia y jabón neutro. Evita papel, ropa o alcohol.",
  "Sácatelos y póntelos con las dos manos para que el marco no se abra con el tiempo.",
  "Guárdalos en su estuche y nunca los apoyes con los cristales hacia abajo.",
  "No los dejes al sol dentro del auto: el calor deforma el marco y daña los tratamientos.",
];

const row = (inner, pad = "0 48px") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="px" style="padding:${pad};">${inner}</td></tr></table>`;
const divider = (pad = "32px 48px") =>
  row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="1" bgcolor="${C.line}" style="height:1px;line-height:1px;font-size:0;background-color:${C.line};">&nbsp;</td></tr></table>`, pad);
const note = (inner, pad = "18px 20px") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.cream}" style="background-color:${C.cream};border-radius:16px;padding:${pad};font-family:${FONT};font-size:14px;line-height:22px;color:${C.ink2};">${inner}</td></tr></table>`;
const spacer = (h) => `<div style="height:${h}px;line-height:${h}px;font-size:0;">&nbsp;</div>`;

function shell(body, footer) {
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
<title>{{ event.Subject }}</title>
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
.step{font-size:10px!important;letter-spacing:0!important}
.thumb,.thumb img{width:64px!important;height:64px!important}
.track{font-size:19px!important;letter-spacing:.06em!important}
.btn-full{width:100%!important}
}
</style>
</head>
<body id="body" style="margin:0;padding:0;background-color:${C.cream};" bgcolor="${C.cream}">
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

const header = () =>
  row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding:0;"><a href="{{ event.SiteUrl }}" target="_blank" style="text-decoration:none;"><img src="{{ event.LogoUrl }}" width="128" height="41" alt="{{ event.StoreName }}" style="display:block;width:128px;height:41px;border:0;color:${C.ink};font-family:${FONT};font-size:18px;font-weight:600;"></a></td>
<td valign="middle" align="right" style="font-family:${FONT};text-align:right;">
<div style="font-size:13px;line-height:18px;color:${C.ink};font-weight:600;font-variant-numeric:tabular-nums;">Pedido N.º {{ event.OrderNumber }}</div>
<div style="font-size:12px;line-height:18px;color:${C.ink4};">{{ event.OrderDate }}</div>
</td></tr></table>`,
    "36px 48px 0",
  );

const headline = () =>
  row(
    `<h1 class="h1" style="margin:0;font-family:${FONT};font-size:34px;line-height:40px;font-weight:500;letter-spacing:-0.025em;color:${C.ink};">{{ event.Heading }}</h1>
<p style="margin:16px 0 0;font-family:${FONT};font-size:16px;line-height:26px;color:${C.ink3};max-width:460px;">{{ event.Intro }}</p>`,
    "44px 48px 0",
  );

function button(variant = "dark") {
  const bg = variant === "dark" ? C.ink : C.paper;
  const fg = variant === "outline" ? C.ink : C.cream;
  const border = variant === "outline" ? `border:1px solid ${C.ink};` : `border:1px solid ${bg};`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn-full" style="border-collapse:separate;">
<tr><td align="center" bgcolor="${bg}" style="background-color:${bg};border-radius:999px;${border}mso-padding-alt:15px 34px;">
<a href="{{ event.CtaUrl }}" target="_blank" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;letter-spacing:-0.005em;color:${fg};text-decoration:none;border-radius:999px;">{{ event.CtaLabel }}&nbsp;&nbsp;&rarr;</a>
</td></tr></table>`;
}

function statusBlock(kind) {
  const btn = button(kind === "delivered" ? "outline" : "dark");
  if (kind === "received") {
    return row(
      `${btn}
${spacer(20)}
${note(`<strong style="color:${C.ink};">Reservamos tu pedido por 48 horas.</strong> Si el pago no se completa en ese plazo, el pedido se cancela automáticamente y los lentes vuelven a quedar disponibles.`)}`,
      "28px 48px 0",
    );
  }
  if (kind === "shipped") {
    const box = `{% if event.Tracking %}${note(
      `<div style="font-size:13px;line-height:18px;color:${C.ink3};">Código de seguimiento</div>
<div class="track" style="padding-top:6px;font-family:${MONO};font-size:24px;line-height:32px;font-weight:600;letter-spacing:0.08em;color:${C.ink};word-break:break-all;">{{ event.Tracking }}</div>
<div style="padding-top:6px;font-size:13px;line-height:20px;color:${C.ink3};">Ingrésalo en el sitio del courier para ver el recorrido de tu paquete.</div>`,
      "22px 24px",
    )}{% else %}${note("Si necesitas el código de seguimiento, respóndenos este correo y te lo enviamos.")}{% endif %}`;
    return row(`${box}${spacer(24)}${btn}`, "28px 48px 0");
  }
  return row(btn, "28px 48px 0");
}

function tracker(current) {
  const seg = (i) => (i < current ? C.ink : i === current ? C.accent : C.line);
  const cells = STEPS.map((_, i) => {
    const gap = i < STEPS.length - 1 ? "padding-right:4px;" : "";
    return `<td width="20%" style="${gap}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="4" bgcolor="${seg(i)}" style="height:4px;line-height:4px;font-size:0;background-color:${seg(i)};border-radius:4px;">&nbsp;</td></tr></table></td>`;
  }).join("");
  const labels = STEPS.map((label, i) => {
    const color = i === current ? C.ink : i < current ? C.ink3 : C.ink4;
    return `<td width="20%" valign="top" class="step" style="padding:10px 4px 0 0;font-family:${FONT};font-size:12px;line-height:16px;color:${color};font-weight:${i === current ? "700" : "400"};">${label}</td>`;
  }).join("");
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" aria-label="Estado: ${STEPS[current]}"><tr>${cells}</tr><tr>${labels}</tr></table>`, "36px 48px 0");
}

const sectionTitle = (text, right = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${FONT};font-size:18px;line-height:24px;font-weight:600;letter-spacing:-0.01em;color:${C.ink};">${text}</td>
${right ? `<td align="right" style="font-family:${FONT};font-size:13px;line-height:24px;color:${C.ink4};">${right}</td>` : ""}
</tr></table>`;

const itemsList = () => `{% for item in event.Items %}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;"><tr>
<td width="80" valign="top" class="thumb" style="width:80px;">{% if item.ImageUrl %}<a href="{% if item.ProductUrl %}{{ item.ProductUrl }}{% else %}{{ event.SiteUrl }}{% endif %}" target="_blank" style="text-decoration:none;"><img src="{{ item.ImageUrl }}" width="80" height="80" alt="{{ item.Name }}" style="display:block;width:80px;height:80px;border:0;border-radius:14px;object-fit:cover;background-color:${C.cream2};font-family:${FONT};font-size:11px;color:${C.ink4};"></a>{% else %}<table role="presentation" width="80" cellpadding="0" cellspacing="0" border="0"><tr><td width="80" height="80" align="center" bgcolor="${C.cream2}" style="width:80px;height:80px;background-color:${C.cream2};border-radius:14px;font-size:0;line-height:0;">&nbsp;</td></tr></table>{% endif %}</td>
<td valign="middle" style="padding:0 12px 0 16px;font-family:${FONT};">
<div style="font-size:15px;line-height:21px;font-weight:600;color:${C.ink};">{{ item.Name }}</div>
{% if item.Variant %}<div style="font-size:13px;line-height:19px;color:${C.ink3};padding-top:2px;">{{ item.Variant }}</div>{% endif %}
<div style="font-size:13px;line-height:19px;color:${C.ink4};padding-top:2px;">Cantidad: {{ item.Quantity }}</div>
</td>
<td valign="middle" align="right" style="font-family:${FONT};white-space:nowrap;text-align:right;">
<div style="font-size:15px;line-height:21px;font-weight:600;color:${C.ink};font-variant-numeric:tabular-nums;">{{ item.LineTotal }}</div>{% if item.ShowUnitPrice %}<div style="font-size:12px;line-height:18px;color:${C.ink4};">{{ item.UnitPrice }} c/u</div>{% endif %}
</td></tr></table>{% endfor %}`;

const totalLine = (label, value, color = C.ink2) =>
  `<tr><td style="padding:5px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${C.ink3};">${label}</td><td align="right" style="padding:5px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${color};font-variant-numeric:tabular-nums;">${value}</td></tr>`;

const totals = () => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;">
<tr><td colspan="2" height="1" bgcolor="${C.line}" style="height:1px;line-height:1px;font-size:0;background-color:${C.line};">&nbsp;</td></tr>
<tr><td colspan="2" height="14" style="height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr>
${totalLine("Subtotal", "{{ event.Subtotal }}")}
{% if event.Discount %}${totalLine("{{ event.DiscountLabel }}", "&minus; {{ event.Discount }}", C.accentInk)}{% endif %}
{% if event.ShippingIsFree %}${totalLine("Despacho", "Gratis", C.accentInk)}{% else %}${totalLine("Despacho", "{{ event.Shipping }}")}{% endif %}
<tr><td colspan="2" height="14" style="height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr>
<tr><td colspan="2" height="1" bgcolor="${C.line}" style="height:1px;line-height:1px;font-size:0;background-color:${C.line};">&nbsp;</td></tr>
<tr>
<td style="padding-top:16px;font-family:${FONT};font-size:16px;line-height:22px;font-weight:600;color:${C.ink};">Total</td>
<td align="right" style="padding-top:16px;font-family:${FONT};font-size:24px;line-height:28px;font-weight:600;letter-spacing:-0.02em;color:${C.ink};font-variant-numeric:tabular-nums;">{{ event.Total }}</td>
</tr></table>`;

const infoCol = (title, body, first) =>
  `<td width="50%" valign="top" class="stack${first ? "" : " stack-gap"}" style="padding:${first ? "0 16px 0 0" : "0 0 0 16px"};font-family:${FONT};">
<div style="font-size:13px;line-height:18px;font-weight:600;color:${C.ink};">${title}</div>
<div style="padding-top:6px;font-size:14px;line-height:22px;color:${C.ink3};">${body}</div>
</td>`;

const deliveryAndPayment = () =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
${infoCol("Despacho a", `<span style="color:${C.ink2};">{{ event.CustomerName }}</span><br>{% if event.AddressLines %}{% for line in event.AddressLines %}{{ line }}<br>{% endfor %}{% else %}Por coordinar contigo{% endif %}`, true)}
${infoCol("Pago", "{{ event.PaymentText }}", false)}
</tr></table>`;

function careBlock() {
  const tips = CARE_TIPS.map(
    (t) => `<tr>
<td width="18" valign="top" style="padding-top:9px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="6" height="6" bgcolor="${C.accent}" style="width:6px;height:6px;font-size:0;line-height:0;background-color:${C.accent};border-radius:6px;">&nbsp;</td></tr></table></td>
<td style="padding:0 0 12px;font-family:${FONT};font-size:14px;line-height:23px;color:${C.ink2};">${t}</td>
</tr>`,
  ).join("");
  const review = "{% if event.InstagramUrl %}¿Qué te parecieron? Respóndenos este correo con tu opinión o etiquétanos en Instagram: nos encanta ver cómo los luces.{% else %}¿Qué te parecieron? Respóndenos este correo con tu opinión; la leemos con atención.{% endif %}";
  return `${divider()}${row(`${sectionTitle("Para que te duren años")}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;">${tips}</table>
${spacer(8)}
${note(review)}`)}`;
}

function footer() {
  const link = (href, text, extra = "") => `<a href="${href}" target="_blank" style="color:${C.cream};text-decoration:none;font-weight:600;${extra}">${text}</a>`;
  const sep = `<span class="sep" style="color:${C.accent};">&nbsp;&nbsp;&middot;&nbsp;&nbsp;</span>`;
  // Separadores solo entre enlaces presentes (WhatsApp · correo · Instagram).
  const links = `{% if event.WhatsappUrl %}${link("{{ event.WhatsappUrl }}", "WhatsApp {{ event.WhatsappLabel }}", "white-space:nowrap;")}{% endif %}{% if event.ReplyTo %}{% if event.WhatsappUrl %}${sep}{% endif %}${link("mailto:{{ event.ReplyTo }}", "{{ event.ReplyTo }}")}{% endif %}{% if event.InstagramUrl %}{% if event.WhatsappUrl or event.ReplyTo %}${sep}{% endif %}${link("{{ event.InstagramUrl }}", "Instagram")}{% endif %}`;
  return `<tr><td height="12" style="height:12px;line-height:12px;font-size:0;">&nbsp;</td></tr>
<tr><td bgcolor="${C.ink}" class="px" style="background-color:${C.ink};border-radius:24px;padding:32px 48px;font-family:${FONT};">
<div style="font-size:18px;line-height:24px;font-weight:500;letter-spacing:-0.01em;color:${C.cream};">¿Dudas con tu pedido?</div>
<div style="padding-top:6px;font-size:14px;line-height:22px;color:${C.creamOnInk};">{% if event.ReplyTo %}Responde este correo o escríbenos; te ayudamos con gusto.{% else %}Escríbenos; te ayudamos con gusto.{% endif %}</div>
<div class="links" style="padding-top:18px;font-size:14px;line-height:24px;color:${C.cream};">${links}</div>
{% if event.StoreAddress %}<div style="padding-top:18px;font-size:13px;line-height:20px;color:${C.creamOnInk};">{{ event.StoreName }} &middot; {{ event.StoreAddress }}</div>{% endif %}
</td></tr>
<tr><td align="center" style="padding:22px 24px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.ink4};text-align:center;">Recibes este correo porque hiciste un pedido en {{ event.StoreName }}.<br>Es un mensaje sobre tu compra, no publicidad. &copy; {{ event.Year }} {{ event.StoreName }}</td></tr>`;
}

function renderHtml(s) {
  const body = [
    header(),
    headline(),
    statusBlock(s.kind),
    s.step === null ? "" : tracker(s.step),
    divider("40px 48px 32px"),
    row(`${sectionTitle(s.kind === "cancelled" ? "Pedido cancelado" : "Tu pedido", "{{ event.ItemCountLabel }}")}
${itemsList()}
${totals()}`),
    divider(),
    row(deliveryAndPayment()),
    s.kind === "delivered" ? careBlock() : "",
    spacer(44),
  ].join("\n");
  return shell(body, footer());
}

function renderText(s) {
  const L = ["{{ event.StoreName|upper }}", "Pedido N.º {{ event.OrderNumber }} · {{ event.OrderDate }}", "", "{{ event.Heading }}", "", "{{ event.Intro }}", ""];
  if (s.step !== null) L.push(`Estado: ${STEPS.map((x, i) => (i === s.step ? `[${x}]` : x)).join(" → ")}`, "");
  if (s.kind === "received") L.push("{{ event.CtaLabel }}: {{ event.CtaUrl }}", "Reservamos tu pedido por 48 horas. Si el pago no se completa en ese plazo, el pedido se cancela automáticamente.", "");
  else if (s.kind === "shipped") L.push("{% if event.Tracking %}Código de seguimiento: {{ event.Tracking }}{% endif %}", "{{ event.CtaLabel }}: {{ event.CtaUrl }}", "");
  else L.push("{{ event.CtaLabel }}: {{ event.CtaUrl }}", "");
  L.push("TU PEDIDO ({{ event.ItemCountLabel }})");
  L.push("{% for item in event.Items %}- {{ item.Name }}{% if item.Variant %} ({{ item.Variant }}){% endif %} × {{ item.Quantity }}: {{ item.LineTotal }}\n{% endfor %}");
  L.push("Subtotal: {{ event.Subtotal }}", "{% if event.Discount %}{{ event.DiscountLabel }}: − {{ event.Discount }}{% endif %}", "Despacho: {{ event.Shipping }}", "Total: {{ event.Total }}", "");
  L.push("DESPACHO A", "{{ event.CustomerName }}", "{{ event.Address }}", "", "PAGO", "{{ event.PaymentText }}", "");
  if (s.kind === "delivered") L.push("PARA QUE TE DUREN AÑOS", ...CARE_TIPS.map((t) => `- ${t}`), "", "¿Qué te parecieron? Respóndenos este correo con tu opinión.", "");
  L.push("¿DUDAS CON TU PEDIDO?", "{% if event.WhatsappUrl %}WhatsApp {{ event.WhatsappLabel }}: {{ event.WhatsappUrl }}{% endif %}", "{% if event.ReplyTo %}Correo: {{ event.ReplyTo }}{% endif %}", "{% if event.InstagramUrl %}Instagram: {{ event.InstagramUrl }}{% endif %}", "", "{{ event.StoreName }} · {{ event.SiteUrl }}");
  return L.join("\n");
}

/** Evento de ejemplo (mismas propiedades que buildStatusEvent) para crear la métrica en Klaviyo. */
function sampleProperties(s) {
  const site = "https://allister-eyewear.com";
  return {
    Status: s.kind,
    Bootstrap: true,
    OrderNumber: 1000,
    OrderDate: "1 de diciembre de 2026",
    CustomerName: "Prueba Allister",
    FirstName: "Prueba",
    Subject: s.subject.replace("{{ event.OrderNumber }}", "1000"),
    Heading: "Correo de prueba",
    Intro: "Evento de ejemplo para crear la métrica en Klaviyo.",
    Preheader: "Evento de ejemplo.",
    Items: [{ Name: "Jane", Sku: "B009", Variant: "Black Gold · Óptico", Quantity: 1, UnitPrice: "$69.900", LineTotal: "$69.900", ShowUnitPrice: false, ImageUrl: null, ProductUrl: `${site}/coleccion` }],
    ItemCount: 1,
    ItemCountLabel: "1 producto",
    Subtotal: "$69.900",
    Discount: null,
    DiscountLabel: null,
    Shipping: "Gratis",
    ShippingIsFree: true,
    Total: "$69.900",
    TotalClp: 69900,
    AddressLines: ["Av. Ejemplo 123", "Providencia, Metropolitana"],
    Address: "Av. Ejemplo 123, Providencia, Metropolitana",
    Tracking: s.kind === "shipped" ? "PRUEBA123" : null,
    PaymentLabel: "Flow · Webpay",
    PaymentText: "Flow · Webpay",
    OrderUrl: site,
    CtaUrl: site,
    CtaLabel: "Ver mi pedido",
    Whatsapp: null,
    WhatsappUrl: null,
    WhatsappLabel: null,
    ReplyTo: REPLY_TO,
    InstagramUrl: null,
    StoreName: "Allister Eyewear",
    StoreAddress: null,
    SiteUrl: site,
    LogoUrl: `${site}/assets/web/logo.png`,
    Year: 2026,
  };
}

/* --------------------------------------------------------------------------------------------- */
/* API                                                                                            */
/* --------------------------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
      method,
      headers: {
        Authorization: `Klaviyo-API-Key ${KEY}`,
        revision: REVISION,
        accept: "application/vnd.api+json",
        ...(body ? { "content-type": "application/vnd.api+json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 2 ** attempt;
      await sleep(wait * 1000);
      continue;
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const e = json?.errors?.[0];
      throw new Error(`${method} ${path} → ${res.status}: ${e?.detail ?? e?.title ?? text.slice(0, 300)}`);
    }
    return json;
  }
  throw new Error(`${method} ${path} → 429 (demasiadas solicitudes)`);
}

const byName = (resource, name) => `/${resource}?filter=${encodeURIComponent(`equals(name,"${name}")`)}`;

async function upsertTemplate(s) {
  const name = templateName(s);
  const attributes = { name, editor_type: "CODE", html: renderHtml(s), text: renderText(s) };
  const found = (await api("GET", byName("templates", name)))?.data?.[0];
  if (found) {
    await api("PATCH", `/templates/${found.id}`, { data: { type: "template", id: found.id, attributes: { html: attributes.html, text: attributes.text } } });
    return { id: found.id, action: "actualizada" };
  }
  const created = await api("POST", "/templates", { data: { type: "template", attributes } });
  return { id: created.data.id, action: "creada" };
}

async function metricIds() {
  const map = new Map();
  let url = "/metrics";
  while (url) {
    const page = await api("GET", url);
    for (const m of page?.data ?? []) map.set(m.attributes?.name, m.id);
    url = page?.links?.next ?? null;
  }
  return map;
}

async function bootstrapMetric(s, email) {
  await api("POST", "/events", {
    data: {
      type: "event",
      attributes: {
        properties: sampleProperties(s),
        metric: { data: { type: "metric", attributes: { name: s.metric } } },
        profile: { data: { type: "profile", attributes: { email } } },
        unique_id: `allister-bootstrap-${s.kind}`,
      },
    },
  });
}

async function findFlow(name) {
  return (await api("GET", byName("flows", name)))?.data?.[0] ?? null;
}

async function createFlow(s, metricId, templateId) {
  const body = {
    data: {
      type: "flow",
      attributes: {
        name: flowName(s),
        definition: {
          triggers: [{ type: "metric", id: metricId }],
          entry_action_id: "email-1",
          actions: [
            {
              temporary_id: "email-1",
              type: "send-email",
              links: { next: null },
              data: {
                status: "draft",
                message: {
                  name: templateName(s),
                  from_email: FROM_EMAIL,
                  from_label: FROM_LABEL,
                  reply_to_email: REPLY_TO,
                  subject_line: subjectLine(s),
                  preview_text: "{{ event.Preheader }}",
                  template_id: templateId,
                  // Correos de pedido: sin "smart sending" (si no, Klaviyo omitiría el 2.º correo del mismo día).
                  smart_sending_enabled: false,
                  // Requiere aprobación de Klaviyo: se marca a mano en la app una vez aprobado.
                  transactional: false,
                  add_tracking_params: false,
                },
              },
            },
          ],
        },
      },
    },
  };
  const res = await api("POST", "/flows", body);
  return res.data.id;
}

/* --------------------------------------------------------------------------------------------- */

if (DRY) {
  const dir = "/tmp/klaviyo-setup";
  mkdirSync(dir, { recursive: true });
  for (const s of STATUSES) {
    writeFileSync(`${dir}/${s.kind}.html`, renderHtml(s));
    writeFileSync(`${dir}/${s.kind}.txt`, renderText(s));
    console.log(`${templateName(s)} → ${dir}/${s.kind}.html | asunto: ${subjectLine(s)}`);
  }
  console.log("\n--dry-run: no se llamó a Klaviyo.");
  process.exit(0);
}

console.log(`Klaviyo · revisión ${REVISION}\n`);
const templates = new Map();
for (const s of STATUSES) {
  const t = await upsertTemplate(s);
  templates.set(s.kind, t.id);
  console.log(`Plantilla ${t.action}: ${templateName(s)} (${t.id})`);
}

let metrics = await metricIds();
const missing = STATUSES.filter((s) => !metrics.has(s.metric));
if (missing.length && testEmail) {
  console.log(`\nCreando ${missing.length} métrica(s) con un evento de ejemplo para ${testEmail}…`);
  for (const s of missing) await bootstrapMetric(s, testEmail);
  for (let i = 0; i < 15 && STATUSES.some((s) => !metrics.has(s.metric)); i++) {
    await sleep(2000);
    metrics = await metricIds();
  }
}

const created = [];
const skipped = [];
const pending = [];
console.log("");
for (const s of STATUSES) {
  const existing = await findFlow(flowName(s));
  if (existing) {
    skipped.push(s);
    console.log(`Flow ya existe (sin cambios): ${flowName(s)} (${existing.id}, estado ${existing.attributes?.status ?? "?"})`);
    continue;
  }
  const metricId = metrics.get(s.metric);
  if (!metricId) {
    pending.push(s);
    console.log(`Flow pendiente: falta la métrica "${s.metric}".`);
    continue;
  }
  await sleep(1100); // Create Flow: 1 solicitud/segundo.
  const id = await createFlow(s, metricId, templates.get(s.kind));
  created.push(s);
  console.log(`Flow creado (borrador): ${flowName(s)} (${id}) ← "${s.metric}"`);
}

console.log(`\nResumen: ${templates.size} plantillas, ${created.length} Flows creados, ${skipped.length} ya existían, ${pending.length} pendientes.`);
if (pending.length) {
  console.log(
    `\nFaltan métricas (${pending.map((s) => `"${s.metric}"`).join(", ")}). Klaviyo crea una métrica con su primer evento.\n` +
      "Vuelve a correr con un perfil de prueba tuyo:  npm run klaviyo:setup -- --test-email=tu@correo.cl",
  );
}
console.log(`
Pasos manuales en Klaviyo (app.klaviyo.com → Flows):
  1. Abre cada Flow "Allister · … (correo de pedido)", revisa el correo con "Preview" usando un evento real o de ejemplo
     y verifica que el remitente ${FROM_EMAIL} esté verificado (Settings → Domains / sending domain).
  2. Pide a Klaviyo aprobar los mensajes como TRANSACCIONALES (en el correo del Flow → "Transactional"; Klaviyo lo revisa).
     Sin esa aprobación Klaviyo solo envía a perfiles con consentimiento de marketing: la mayoría de los clientes
     NO recibiría su correo de pedido. Hasta entonces deja /admin/correo en "Gmail".
  3. Pon cada correo y cada Flow en "Live" (los Flows se crearon en borrador: no envían nada).
  4. Recién entonces cambia /admin/correo → "Enviar correos con" a "Klaviyo". Si Klaviyo falla, la tienda envía por Gmail.
`);
