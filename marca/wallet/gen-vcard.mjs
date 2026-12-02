// Genera card/allister-eyewear.vcf (con foto) y un QR que contiene la vCard
// completa sin foto, para que la cámara del teléfono ofrezca "Agregar contacto".
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import QRCode from "qrcode";
import { brand as b } from "./brand.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const card = path.join(dir, "..", "card");

// vCard 3.0: máxima compatibilidad iOS/Android. Saltos CRLF y plegado a 75 bytes.
const esc = (s) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const fold = (line) => {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  let out = "", i = 0;
  while (i < bytes.length) {
    const n = i === 0 ? 75 : 74;
    out += (i === 0 ? "" : "\r\n ") + bytes.subarray(i, i + n).toString("utf8");
    i += n;
  }
  return out;
};

// compact=true: solo lo esencial, para que el QR quede legible impreso.
function vcard({ compact }) {
  const a = b.address;
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${esc(b.person.last)};${esc(b.person.first)};;;`,
    `FN:${esc(b.person.full)}`,
    `ORG:${esc(b.org)}`,
    `TEL;TYPE=CELL,VOICE:${b.phoneE164}`,
    `EMAIL;TYPE=INTERNET,PREF:${b.email}`,
    `URL:${b.web}`,
  ];
  if (!compact) {
    // Etiquetas estilo Apple (item1.X-ABLabel) para URLs extra.
    lines.push(
      `item1.URL:${b.whatsapp}`,
      "item1.X-ABLabel:WhatsApp",
      `item2.URL:${b.presentation}`,
      "item2.X-ABLabel:Presentación",
      `X-SOCIALPROFILE;TYPE=instagram:${b.instagram}`,
      `X-SOCIALPROFILE;TYPE=tiktok:${b.tiktok}`,
      `ADR;TYPE=WORK:;;${esc(a.street)};${esc(a.city)};${esc(a.region)};;${esc(a.country)}`,
      `NOTE:${esc(`${b.tagline} ${b.note}`)}`,
      `PHOTO;ENCODING=b;TYPE=JPEG:${readFileSync(path.join(dir, "vcard-photo.jpg")).toString("base64")}`,
    );
  }
  lines.push("REV:" + new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, ""), "END:VCARD");
  return lines.map(fold).join("\r\n") + "\r\n";
}

const full = vcard({ compact: false });
writeFileSync(path.join(card, "allister-eyewear.vcf"), full);
// Copia pública para la tienda: https://allister-eyewear.com/tarjeta.vcf
writeFileSync(path.join(dir, "..", "..", "public", "tarjeta.vcf"), full);
console.log("vcf:", full.length, "bytes");

// QR con vCard compacta embebida. Nivel M; ~250 bytes queda en versión ~11, imprimible.
const compact = vcard({ compact: true });
const opts = { errorCorrectionLevel: "M", margin: 4, width: 1200, color: { dark: "#151311", light: "#FFFFFF" } };
await QRCode.toFile(path.join(card, "qr-vcard.svg"), compact, { ...opts, type: "svg" });
await QRCode.toFile(path.join(card, "qr-vcard.png"), compact, { ...opts, type: "png" });
console.log("qr-vcard:", compact.length, "bytes en QR");

// QR de la tarjeta digital para la web y para imprimir: apunta a /tarjeta, así
// quien escanea siempre ve la versión actual (Wallet, vCard, WhatsApp).
const pub = path.join(dir, "..", "..", "public", "assets", "img", "brand");
await QRCode.toFile(path.join(pub, "qr-tarjeta.svg"), b.card, { ...opts, type: "svg" });
await QRCode.toFile(path.join(card, "qr-tarjeta.png"), b.card, { ...opts, type: "png" });
console.log("qr-tarjeta:", b.card);
