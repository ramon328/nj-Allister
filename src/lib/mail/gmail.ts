import "server-only";
import crypto from "node:crypto";
import { GoogleError, refreshAccessToken } from "./google";

/**
 * Envío por la API de Gmail (users.messages.send) con un refresh token de la
 * cuenta conectada. El access token se cachea en memoria hasta poco antes de vencer.
 */
const TIMEOUT_MS = 15_000;
const tokenCache = new Map<string, { accessToken: string; expiresAt: number }>();

export type GmailMessage = {
  fromEmail: string;
  fromName: string;
  to: string[];
  replyTo?: string | null;
  subject: string;
  html: string;
  text: string;
};

const cacheKey = (refreshToken: string) => crypto.createHash("sha256").update(refreshToken).digest("hex");

async function accessToken(refreshToken: string): Promise<string> {
  const k = cacheKey(refreshToken);
  const hit = tokenCache.get(k);
  if (hit && hit.expiresAt - 60_000 > Date.now()) return hit.accessToken;
  const fresh = await refreshAccessToken(refreshToken);
  tokenCache.set(k, fresh);
  return fresh.accessToken;
}

export function forgetAccessToken(refreshToken: string): void {
  tokenCache.delete(cacheKey(refreshToken));
}

/** Sin saltos de línea: evita inyección de cabeceras. */
const clean = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/** RFC 2047: palabras codificadas =?UTF-8?B?…?= de máx. 75 caracteres, sin partir caracteres multibyte. */
export function encodeHeaderWord(value: string): string {
  const v = clean(value);
  if (isAscii(v)) return v;
  const words: string[] = [];
  let chunk = "";
  for (const ch of v) {
    if (Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

function formatAddress(name: string, email: string): string {
  const n = clean(name);
  if (!n) return `<${clean(email)}>`;
  const display = isAscii(n) ? `"${n.replace(/["\\]/g, "\\$&")}"` : encodeHeaderWord(n);
  return `${display} <${clean(email)}>`;
}

const b64Lines = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");

/** Mensaje RFC 2822 multipart/alternative (texto + HTML), UTF-8 en base64. */
export function buildMime(msg: GmailMessage): string {
  const boundary = `alt_${crypto.randomBytes(12).toString("hex")}`;
  const headers = [
    `From: ${formatAddress(msg.fromName, msg.fromEmail)}`,
    `To: ${msg.to.map(clean).join(", ")}`,
    ...(msg.replyTo ? [`Reply-To: ${clean(msg.replyTo)}`] : []),
    `Subject: ${encodeHeaderWord(msg.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  return [
    headers.join("\r\n"),
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(msg.text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(msg.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** Envía y devuelve el id del mensaje en Gmail. Lanza GoogleError (invalid_grant = hay que reconectar). */
export async function sendGmail(refreshToken: string, msg: GmailMessage): Promise<{ id: string }> {
  const raw = Buffer.from(buildMime(msg), "utf8").toString("base64url");
  const send = async (token: string) => {
    try {
      return await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (e) {
      throw new GoogleError("timeout", e instanceof Error ? e.message : "Sin respuesta de Gmail");
    }
  };
  let res = await send(await accessToken(refreshToken));
  if (res.status === 401) {
    // Token revocado o vencido antes de tiempo: un reintento con token nuevo.
    forgetAccessToken(refreshToken);
    res = await send(await accessToken(refreshToken));
  }
  const data = (await res.json().catch(() => null)) as { id?: string; error?: { message?: string; status?: string } } | null;
  if (!res.ok || !data?.id) {
    const message = data?.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 401) throw new GoogleError("invalid_grant", message, res.status);
    throw new GoogleError("http", message, res.status);
  }
  return { id: data.id };
}
