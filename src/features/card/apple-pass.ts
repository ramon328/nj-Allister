import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PKPass } from "passkit-generator";

/**
 * Firma el modelo src/features/card/pass/ con los certificados de Apple
 * entregados por variables de entorno. Sin certificados devuelve null y la
 * ruta /tarjeta.pkpass redirige a /tarjeta (vCard).
 *
 * Los PEM pueden ir tal cual (multilínea) o en base64.
 */
const MODEL = path.join(process.cwd(), "src", "features", "card", "pass");
const FILES = ["pass.json", "icon.png", "icon@2x.png", "icon@3x.png", "logo.png", "logo@2x.png", "logo@3x.png", "thumbnail.png", "thumbnail@2x.png", "thumbnail@3x.png"];

function pem(name: string): Buffer | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  return raw.includes("-----BEGIN") ? Buffer.from(raw.replace(/\\n/g, "\n")) : Buffer.from(raw, "base64");
}

export function appleWalletConfigured(): boolean {
  return Boolean(
    process.env.APPLE_WALLET_TEAM_ID &&
      process.env.APPLE_WALLET_PASS_TYPE_ID &&
      process.env.APPLE_WALLET_WWDR_PEM &&
      process.env.APPLE_WALLET_SIGNER_CERT_PEM &&
      process.env.APPLE_WALLET_SIGNER_KEY_PEM,
  );
}

export async function buildApplePass(): Promise<Buffer | null> {
  if (!appleWalletConfigured()) return null;
  const buffers: Record<string, Buffer> = {};
  await Promise.all(FILES.map(async (f) => { buffers[f] = await readFile(path.join(MODEL, f)); }));
  const pass = new PKPass(
    buffers,
    {
      wwdr: pem("APPLE_WALLET_WWDR_PEM")!,
      signerCert: pem("APPLE_WALLET_SIGNER_CERT_PEM")!,
      signerKey: pem("APPLE_WALLET_SIGNER_KEY_PEM")!,
      signerKeyPassphrase: process.env.APPLE_WALLET_SIGNER_KEY_PASS || undefined,
    },
    {
      teamIdentifier: process.env.APPLE_WALLET_TEAM_ID!,
      passTypeIdentifier: process.env.APPLE_WALLET_PASS_TYPE_ID!,
      serialNumber: process.env.APPLE_WALLET_PASS_SERIAL ?? "allister-tarjeta-001",
    },
  );
  return pass.getAsBuffer();
}
