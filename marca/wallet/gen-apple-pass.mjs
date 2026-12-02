// Firma allister.pass/ y produce card/allister-eyewear.pkpass.
//
// Requiere cuenta Apple Developer. Variables de entorno:
//   APPLE_TEAM_ID            Team ID (10 caracteres)
//   APPLE_PASS_TYPE_ID       ej. pass.com.allister-eyewear.tarjeta (creado en developer.apple.com)
//   APPLE_WWDR_PEM           ruta al certificado WWDR G4 en PEM
//   APPLE_SIGNER_CERT_PEM    ruta al certificado del Pass Type ID en PEM
//   APPLE_SIGNER_KEY_PEM     ruta a la llave privada en PEM
//   APPLE_SIGNER_KEY_PASS    passphrase de la llave (opcional)
//
// Ver README.md para obtener los PEM con openssl.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { PKPass } from "passkit-generator";

const dir = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const missing = ["APPLE_TEAM_ID", "APPLE_PASS_TYPE_ID", "APPLE_WWDR_PEM", "APPLE_SIGNER_CERT_PEM", "APPLE_SIGNER_KEY_PEM"].filter((k) => !env[k]);
if (missing.length) {
  console.error("Faltan variables de entorno:", missing.join(", "));
  console.error("Sin certificados Apple no se puede firmar el pase. Ver wallet/README.md.");
  process.exit(1);
}
for (const k of ["APPLE_WWDR_PEM", "APPLE_SIGNER_CERT_PEM", "APPLE_SIGNER_KEY_PEM"]) {
  if (!existsSync(env[k])) {
    console.error(`No existe ${k}=${env[k]}`);
    process.exit(1);
  }
}

const pass = await PKPass.from(
  {
    model: path.join(dir, "allister.pass"),
    certificates: {
      wwdr: readFileSync(env.APPLE_WWDR_PEM),
      signerCert: readFileSync(env.APPLE_SIGNER_CERT_PEM),
      signerKey: readFileSync(env.APPLE_SIGNER_KEY_PEM),
      signerKeyPassphrase: env.APPLE_SIGNER_KEY_PASS,
    },
  },
  {
    teamIdentifier: env.APPLE_TEAM_ID,
    passTypeIdentifier: env.APPLE_PASS_TYPE_ID,
    serialNumber: env.APPLE_PASS_SERIAL ?? "allister-tarjeta-001",
  },
);

const outFile = path.join(dir, "..", "card", "allister-eyewear.pkpass");
writeFileSync(outFile, pass.getAsBuffer());
console.log("pkpass generado:", outFile);
