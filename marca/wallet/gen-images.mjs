// Genera todas las versiones del logo desde un único master de 2048 px.
//
// Los PNG que traía el repo (assets/logo.png y logo-light.png, 900x332) venían
// recortados: "EYEWEAR" quedaba cortado por abajo y el círculo de la marca se
// salía del encuadre. Acá se rehace todo desde logo-allister-2048.jpg, que es
// negro sobre blanco: se convierte a máscara de opacidad y se tiñe del color
// que toque, así cualquier tamaño sale nítido y con fondo transparente.
//
// Salidas:
//   assets/mark-ink.png, mark-cream.png      marca (la A en el círculo)
//   assets/lockup-ink.png, lockup-cream.png  logo completo
//   assets/logo-icon.webp                    ícono del sitio de marca
//   wallet/allister.pass/icon|logo|thumbnail 1x/2x/3x
//   wallet/vcard-photo.jpg                   foto de la vCard
//   ../public/apple-icon.png                 pantalla de inicio en iPhone
//   ../public/assets/img/brand/logo-icon.webp
//   ../public/assets/web/logo-light.png      logo del footer y "Próximamente"
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import path from "node:path";

const dir = path.dirname(fileURLToPath(import.meta.url));
const assets = path.join(dir, "..", "assets");
const pass = path.join(dir, "allister.pass");
const pub = path.join(dir, "..", "..", "public");
const MASTER = path.join(pub, "assets", "img", "brand", "logo-allister-2048.jpg");

const CREAM = { r: 244, g: 239, b: 231 };
const INK = { r: 21, g: 19, b: 17 };
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

/** Máscara de opacidad del master: tinta = 255, papel = 0. */
async function maskOf(input) {
  return sharp(input)
    .flatten({ background: "#ffffff" })
    .greyscale()
    .negate()
    .linear(1.9, -40) // el master tiene el negro algo lavado; esto lo recupera
    .toColourspace("b-w")
    .png()
    .toBuffer();
}

/** Lee la máscara como un byte por píxel, sea cual sea el número de canales. */
async function grey(mask) {
  const { data, info } = await sharp(mask).raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * info.channels];
  return { data: out, width: info.width, height: info.height };
}

/** Recorta la máscara al rectángulo que ocupa la tinta. */
async function trimmed(mask) {
  const info = await grey(mask);
  const data = info.data;
  let top = info.height, left = info.width, bottom = -1, right = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[y * info.width + x] < 24) continue;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  return sharp(mask).extract({ left, top, width: right - left + 1, height: bottom - top + 1 }).png().toBuffer();
}

/**
 * Corta la marca (la A en el círculo) del resto del logo buscando la primera
 * columna vacía larga: es el aire entre el círculo y la "A" de ALLISTER.
 */
async function splitMark(mask, side = "mark") {
  const info = await grey(mask);
  const data = info.data;
  const ink = new Array(info.width).fill(0);
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) if (data[y * info.width + x] >= 24) ink[x]++;
  }
  const minGap = Math.round(info.height * 0.08);
  let run = 0, cut = -1;
  for (let x = 0; x < info.width; x++) {
    run = ink[x] === 0 ? run + 1 : 0;
    if (run >= minGap) { cut = x - run + 1; break; }
  }
  if (cut < 0) throw new Error("no se encontró el corte entre la marca y el texto");
  const box = side === "mark"
    ? { left: 0, top: 0, width: cut, height: info.height }
    : { left: cut, top: 0, width: info.width - cut, height: info.height };
  return sharp(mask).extract(box).png().toBuffer();
}

/** Pinta una máscara del color dado, sobre fondo transparente. */
async function tint(mask, color) {
  const info = await grey(mask);
  return sharp({ create: { width: info.width, height: info.height, channels: 3, background: color } })
    .joinChannel(Buffer.from(info.data), { raw: { width: info.width, height: info.height, channels: 1 } })
    .png()
    .toBuffer();
}

const fitH = (src, height) => sharp(src).resize({ height, fit: "inside", kernel: "lanczos3" }).png().toBuffer();
const fitBox = (src, w, h) => sharp(src).resize({ width: w, height: h, fit: "inside", kernel: "lanczos3" }).png().toBuffer();

const master = await trimmed(await maskOf(MASTER));
const markMask = await trimmed(await splitMark(master, "mark"));
// Solo el texto: donde la marca ya aparece aparte (el nav de la presentación)
// repetir el círculo sería mostrar dos veces el mismo símbolo.
const wordMask = await trimmed(await splitMark(master, "word"));

const markInk = await tint(markMask, INK);
const markCream = await tint(markMask, CREAM);
const lockupInk = await tint(master, INK);
const lockupCream = await tint(master, CREAM);
const wordCream = await tint(wordMask, CREAM);
const wordInk = await tint(wordMask, INK);

await sharp(markInk).toFile(path.join(assets, "mark-ink.png"));
await sharp(markCream).toFile(path.join(assets, "mark-cream.png"));
await sharp(lockupInk).toFile(path.join(assets, "lockup-ink.png"));
await sharp(lockupCream).toFile(path.join(assets, "lockup-cream.png"));
await sharp(await fitH(wordCream, 320)).png().toFile(path.join(assets, "wordmark-light.png"));
await sharp(await fitH(wordInk, 320)).png().toFile(path.join(assets, "wordmark.png"));
console.log("ok masters");

const canvas = (w, h, background) => sharp({ create: { width: w, height: h, channels: 4, background } });
const rounded = (w, h, r) => Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" fill="#000"/></svg>`);

async function scaled(name, w0, h0, make) {
  for (const [suffix, k] of [["", 1], ["@2x", 2], ["@3x", 3]]) {
    await (await make(w0 * k, h0 * k)).toFile(path.join(pass, `${name}${suffix}.png`));
  }
  console.log("ok", name);
}

// icon 29x29 pt: la marca centrada sobre crema. Wallet le aplica su redondeado.
await scaled("icon", 29, 29, async (w, h) =>
  canvas(w, h, CREAM).composite([{ input: await fitH(markInk, Math.round(h * 0.74)), gravity: "centre" }]),
);

// logo 160x50 pt: el lockup claro pegado a la izquierda, fondo transparente.
await scaled("logo", 160, 50, async (w, h) =>
  canvas(w, h, CLEAR).composite([{ input: await fitBox(lockupCream, w, Math.round(h * 0.95)), gravity: "west" }]),
);

// thumbnail 90x90 pt: la marca sobre crema con esquinas redondeadas.
await scaled("thumbnail", 90, 90, async (w, h) =>
  canvas(w, h, CREAM).composite([
    { input: await fitH(markInk, Math.round(h * 0.7)), gravity: "centre" },
    { input: rounded(w, h, Math.round(w * 0.18)), blend: "dest-in" },
  ]),
);

// Foto de la vCard: cuadrada, la marca sobre crema.
await canvas(512, 512, CREAM)
  .composite([{ input: await fitH(markInk, 358), gravity: "centre" }])
  .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
  .toFile(path.join(dir, "vcard-photo.jpg"));
console.log("ok vcard-photo.jpg");

// apple-icon 180x180: sin transparencia, iOS le pone su propio redondeado.
await canvas(180, 180, CREAM)
  .composite([{ input: await fitH(markInk, 126), gravity: "centre" }])
  .png()
  .toFile(path.join(pub, "apple-icon.png"));
console.log("ok apple-icon.png");

// Ícono del sitio: disco crema con la marca en tinta, recortado en círculo y
// transparente por fuera, que es como se usa sobre los fondos oscuros. 512 px
// para que se vea nítido en cualquier densidad.
const circle = (d) => Buffer.from(`<svg width="${d}" height="${d}"><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2}" fill="#000"/></svg>`);
const iconRound = await canvas(512, 512, CREAM)
  .composite([
    { input: await fitH(markInk, 352), gravity: "centre" },
    { input: circle(512), blend: "dest-in" },
  ])
  .png()
  .toBuffer();
for (const out of [path.join(pub, "assets", "img", "brand", "logo-icon.webp"), path.join(assets, "logo-icon.webp")]) {
  await sharp(iconRound).webp({ quality: 92 }).toFile(out);
}
console.log("ok logo-icon.webp");

// Logo claro del footer y de "Próximamente", completo y sin cortes.
// La misma pareja va a assets/ porque la web de presentación la usa en el nav.
for (const base of [path.join(pub, "assets", "web"), assets]) {
  await sharp(await fitH(lockupCream, 360)).png().toFile(path.join(base, "logo-light.png"));
  await sharp(await fitH(lockupInk, 360)).png().toFile(path.join(base, "logo.png"));
}
const light = await sharp(path.join(pub, "assets", "web", "logo-light.png")).metadata();
console.log("ok logo-light.png", `${light.width}x${light.height}`);
