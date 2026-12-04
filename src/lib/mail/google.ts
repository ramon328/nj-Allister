import "server-only";
import { publicEnv } from "@/lib/env";

/**
 * OAuth 2.0 de Google con fetch (sin googleapis). Solo el alcance gmail.send:
 * la tienda puede enviar como la cuenta conectada, pero no leer su bandeja.
 */
export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.send"] as const;
export const OAUTH_STATE_COOKIE = "allister_google_oauth_state";
export const CALLBACK_PATH = "/api/admin/correo/google/callback";
const TIMEOUT_MS = 10_000;

export type GoogleErrorCode = "not_configured" | "invalid_grant" | "http" | "timeout" | "bad_response";

export class GoogleError extends Error {
  constructor(public code: GoogleErrorCode, message: string, public status?: number) {
    super(message);
    this.name = "GoogleError";
  }
}

export function googleOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
}

function credentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new GoogleError("not_configured", "Faltan GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET");
  return { clientId, clientSecret };
}

/**
 * URI de redirección registrado en Google Cloud. En producción siempre es
 * NEXT_PUBLIC_SITE_URL; en desarrollo usa el origen real de la petición, para que
 * funcione en cualquier puerto (localhost:3005, etc.).
 */
export function googleRedirectUri(requestOrigin?: string | null, callbackPath: string = CALLBACK_PATH): string {
  const base = process.env.NODE_ENV !== "production" && requestOrigin ? requestOrigin.replace(/\/+$/, "") : publicEnv.siteUrl;
  return `${base}${callbackPath}`;
}

/** URL del diálogo de Google. `scopes` por defecto: los del correo (Gmail); Merchant Center pasa los suyos. */
export function googleAuthUrl(opts: { redirectUri: string; state: string; loginHint?: string | null; scopes?: readonly string[] }): string {
  const { clientId } = credentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: (opts.scopes ?? GOOGLE_SCOPES).join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: opts.state,
  });
  if (opts.loginHint) params.set("login_hint", opts.loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

type TokenResponse = { access_token?: string; expires_in?: number; refresh_token?: string; id_token?: string; scope?: string; error?: string; error_description?: string };

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  let res: Response;
  try {
    res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    throw new GoogleError("timeout", e instanceof Error ? e.message : "Sin respuesta de Google");
  }
  const data = (await res.json().catch(() => null)) as TokenResponse | null;
  if (!res.ok || !data) {
    if (data?.error === "invalid_grant") throw new GoogleError("invalid_grant", data.error_description ?? "invalid_grant", res.status);
    throw new GoogleError("http", data?.error_description ?? data?.error ?? `HTTP ${res.status}`, res.status);
  }
  return data;
}

/** Lee el correo del id_token (llega directo de Google por TLS en el canje: no hace falta verificar firma). */
function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const part = idToken.split(".")[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { email?: unknown; email_verified?: unknown };
    return typeof payload.email === "string" && payload.email_verified !== false ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function exchangeCode(code: string, redirectUri: string): Promise<{ refreshToken: string; email: string; scopes: string[] }> {
  const { clientId, clientSecret } = credentials();
  const data = await tokenRequest({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" });
  const scopes = (data.scope ?? "").split(" ").filter(Boolean);
  const email = emailFromIdToken(data.id_token);
  if (!data.refresh_token) throw new GoogleError("bad_response", "Google no entregó un refresh token. Quita el acceso de la app en tu cuenta de Google y vuelve a conectar.");
  if (!email) throw new GoogleError("bad_response", "Google no entregó el correo de la cuenta.");
  return { refreshToken: data.refresh_token, email, scopes };
}

export async function refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresAt: number }> {
  const { clientId, clientSecret } = credentials();
  const data = await tokenRequest({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token" });
  if (!data.access_token) throw new GoogleError("bad_response", "Google no entregó un access token.");
  return { accessToken: data.access_token, expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000 };
}

/** Revoca el token en Google. Si ya no era válido, no es error. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    console.error("[google] revoke", e instanceof Error ? e.message : e);
  }
}
