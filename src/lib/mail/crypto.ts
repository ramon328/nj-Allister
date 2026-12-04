import "server-only";
import crypto from "node:crypto";

/**
 * Cifrado simétrico AES-256-GCM para secretos guardados en la base (refresh token de Google).
 * Llave: MAIL_TOKEN_KEY = 32 bytes en base64. Formato: "v1.<iv>.<tag>.<ciphertext>" (base64url).
 */
const VERSION = "v1";

/** Variables de la llave, en orden de preferencia (la primera definida manda). */
export type KeyEnv = readonly string[];
const MAIL_KEY: KeyEnv = ["MAIL_TOKEN_KEY"];
/** Token de Meta: llave propia o, si no está, la del correo. */
export const META_KEY: KeyEnv = ["META_TOKEN_KEY", "MAIL_TOKEN_KEY"];
/** Token de Google Merchant Center: llave propia o, si no está, la del correo. */
export const GOOGLE_KEY: KeyEnv = ["GOOGLE_TOKEN_KEY", "MAIL_TOKEN_KEY"];

function key(envs: KeyEnv = MAIL_KEY): Buffer {
  const name = envs.find((n) => process.env[n]?.trim()) ?? envs[0];
  const raw = process.env[name];
  if (!raw) throw new Error(`Falta la variable de entorno ${envs.join(" o ")}`);
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error(`${name} debe ser de 32 bytes en base64`);
  return buf;
}

export function tokenKeyConfigured(envs: KeyEnv = MAIL_KEY): boolean {
  try {
    key(envs);
    return true;
  } catch {
    return false;
  }
}

export function encryptSecret(plain: string, envs: KeyEnv = MAIL_KEY): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(envs), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

export function decryptSecret(payload: string, envs: KeyEnv = MAIL_KEY): string {
  const [v, iv, tag, data] = payload.split(".");
  if (v !== VERSION || !iv || !tag || !data) throw new Error("Secreto cifrado con formato inválido");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(envs), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
