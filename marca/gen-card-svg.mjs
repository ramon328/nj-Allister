import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const dir = path.dirname(fileURLToPath(import.meta.url));
const qr = readFileSync(path.join(dir, "card/qr.svg"), "utf8").replace(/^<\?xml[\s\S]*?\?>/, "");
const W = 1011, H = 638, GAP = 130;
const CREAM = "#f4efe7", INK = "#151311", GOLD = "#b8874a", GOLD2 = "#d9a86a";
const SERIES = "'Clash Display',Georgia,serif";
const SANS = "Satoshi,Arial,sans-serif";

const front = `
<g transform="translate(0 0)">
  <rect width="${W}" height="${H}" fill="${INK}"/>
  <ellipse cx="${W * .87}" cy="${H * .2}" rx="${W * .5}" ry="${H * .72}" fill="rgba(184,135,74,.24)"/>
  <ellipse cx="${W * .08}" cy="${H * 1.05}" rx="${W * .42}" ry="${H * .6}" fill="rgba(217,168,106,.1)"/>
  <text x="70" y="150" font-family="${SANS}" font-size="40" letter-spacing="8" fill="${CREAM}" font-weight="700">ALLISTER</text>
  <text x="70" y="198" font-family="${SANS}" font-size="40" letter-spacing="8" fill="${GOLD2}" font-weight="700">EYEWEAR</text>
  <line x1="70" y1="316" x2="116" y2="316" stroke="${GOLD}" stroke-width="3"/>
  <text x="70" y="378" font-family="${SANS}" font-size="23" letter-spacing="6" fill="${GOLD2}">ANTEOJOS DE AUTOR</text>
  <text x="70" y="452" font-family="${SERIES}" font-size="62" fill="${CREAM}">El nivel que</text>
  <text x="70" y="522" font-family="${SERIES}" font-size="62" fill="#d9aa6b">podemos lograr.</text>
  <line x1="70" y1="${H - 66}" x2="${W - 70}" y2="${H - 66}" stroke="rgba(244,239,231,.18)" stroke-width="1"/>
  <text x="70" y="${H - 30}" font-family="${SERIES}" font-size="20" letter-spacing="5" fill="rgba(244,239,231,.66)">FILTRO AZUL · POLARIZADA · MAGNÉTICA</text>
</g>`;

const back = `
<g transform="translate(${W + GAP} 0)">
  <rect width="${W}" height="${H}" fill="${CREAM}"/>
  <circle cx="130" cy="90" r="230" fill="rgba(184,135,74,.12)"/>
  <text x="70" y="112" font-family="${SANS}" font-size="29" letter-spacing="6" fill="rgba(21,19,17,.5)" font-weight="600">ALLISTER EYEWEAR&#174;</text>
  <g transform="translate(${W / 2 - 165} ${H / 2 - 168})">${qr}</g>
  <text x="${W / 2}" y="${H / 2 + 166}" text-anchor="middle" font-family="${SERIES}" font-size="48" fill="${INK}">Escanea y conoce el nivel.</text>
  <text x="${W / 2}" y="${H / 2 + 208}" text-anchor="middle" font-family="${SANS}" font-size="26" fill="rgba(21,19,17,.6)">Presentacion de marca, coleccion y estandar.</text>
  <line x1="70" y1="${H - 66}" x2="${W - 70}" y2="${H - 66}" stroke="rgba(21,19,17,.18)" stroke-width="1"/>
  <text x="70" y="${H - 30}" font-family="${SERIES}" font-size="28" fill="${GOLD}" font-weight="600">allister-eyewear.com</text>
  <text x="${W - 70}" y="${H - 30}" text-anchor="end" font-family="${SANS}" font-size="22" letter-spacing="4" fill="rgba(21,19,17,.55)">MM · CHILE</text>
</g>`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * 2 + GAP}" height="${H}" viewBox="0 0 ${W * 2 + GAP} ${H}">
${front}
${back}
</svg>`;
writeFileSync(path.join(dir, "card/tarjeta-allister.svg"), svg);
console.log("SVG generado:", svg.length, "bytes");