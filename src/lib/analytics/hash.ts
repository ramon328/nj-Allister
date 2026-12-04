import { createHash } from "node:crypto";

/* Normalización + SHA-256 de datos del cliente para Meta Conversions API y TikTok Events API.
   Solo servidor (node:crypto). Nunca se envía un correo o teléfono en claro a las plataformas. */

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Correo: sin espacios y en minúsculas. Vacío o inválido → "". */
export function normalizeEmail(raw: string | null | undefined): string {
  const v = (raw ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : "";
}

/**
 * Teléfono en dígitos con código de país (Chile por defecto), sin "+" ni ceros iniciales.
 * "+56 9 1234 5678" · "912345678" · "0056912345678" → "56912345678". Vacío o muy corto → "".
 */
export function normalizePhone(raw: string | null | undefined, countryCode = "56"): string {
  let d = (raw ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!d) return "";
  // Móvil chileno sin código de país (9 dígitos que parten en 9) o fijo de 9 dígitos.
  if (countryCode === "56" && d.length === 9) d = `56${d}`;
  // Móvil antiguo de 8 dígitos (sin el 9 inicial).
  else if (countryCode === "56" && d.length === 8) d = `569${d}`;
  return d.length >= 10 && d.length <= 15 ? d : "";
}

/** Hash del valor normalizado, o undefined si está vacío (las APIs no aceptan hashes de "" ). */
export const hashOrUndefined = (normalized: string): string | undefined => (normalized ? sha256(normalized) : undefined);

/** Meta: teléfono como dígitos (sin "+"). */
export const metaHashedPhone = (raw: string | null | undefined) => hashOrUndefined(normalizePhone(raw));
/** TikTok: teléfono en E.164 (con "+"). */
export const tiktokHashedPhone = (raw: string | null | undefined) => {
  const d = normalizePhone(raw);
  return d ? sha256(`+${d}`) : undefined;
};
export const hashedEmail = (raw: string | null | undefined) => hashOrUndefined(normalizeEmail(raw));
