import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { googleAuthUrl, googleOAuthConfigured, googleRedirectUri, OAUTH_STATE_COOKIE } from "@/lib/mail/google";
import { tokenKeyConfigured } from "@/lib/mail/crypto";

export const dynamic = "force-dynamic";

/** Inicia la conexión de la cuenta de Google Workspace (solo admin). */
export async function GET(request: NextRequest) {
  const back = (qs: string) => NextResponse.redirect(new URL(`/admin/correo?${qs}`, request.nextUrl.origin), 303);
  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/correo", request.nextUrl.origin), 303);
  if (!googleOAuthConfigured()) return back("error=config");
  if (!tokenKeyConfigured()) return back("error=llave");

  const state = crypto.randomBytes(32).toString("hex");
  const res = NextResponse.redirect(googleAuthUrl({ redirectUri: googleRedirectUri(request.nextUrl.origin), state, loginHint: request.nextUrl.searchParams.get("cuenta") }), 303);
  res.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/api/admin/correo/google",
    maxAge: 600,
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
