import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { googleAuthUrl, googleOAuthConfigured, googleRedirectUri } from "@/lib/mail/google";
import { GOOGLE_CALLBACK_PATH, GOOGLE_OAUTH_STATE_COOKIE, GOOGLE_STATE_COOKIE_PATH, MERCHANT_SCOPES } from "@/lib/google/merchant";
import { googleKeyReady } from "@/features/google/server";

export const dynamic = "force-dynamic";

/** Inicia "Conectar con Google" (Merchant Center). Solo admin. */
export async function GET(request: NextRequest) {
  const back = (qs: string) => NextResponse.redirect(new URL(`/admin/canales/google?${qs}`, request.nextUrl.origin), 303);
  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/canales/google", request.nextUrl.origin), 303);
  if (!googleOAuthConfigured()) return back("error=config");
  if (!googleKeyReady()) return back("error=llave");

  const state = crypto.randomBytes(32).toString("hex");
  const url = googleAuthUrl({ redirectUri: googleRedirectUri(request.nextUrl.origin, GOOGLE_CALLBACK_PATH), state, scopes: MERCHANT_SCOPES });
  const res = NextResponse.redirect(url, 303);
  res.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, state, { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: GOOGLE_STATE_COOKIE_PATH, maxAge: 600 });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
