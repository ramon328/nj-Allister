import QRCode from "qrcode";

const url = process.argv[2] ?? "https://allister-marca.vercel.app";
const out = new URL("./card/", import.meta.url).pathname;

await QRCode.toFile(`${out}qr.svg`, url, {
  type: "svg",
  errorCorrectionLevel: "M",
  margin: 4,
  width: 1200,
  color: { dark: "#151311", light: "#FFFFFF" },
  toSvg: { scalable: true },
});
await QRCode.toFile(`${out}qr.png`, url, {
  type: "png",
  errorCorrectionLevel: "M",
  margin: 4,
  width: 1200,
  color: { dark: "#151311", light: "#FFFFFF" },
});
console.log("QR generado para:", url);
