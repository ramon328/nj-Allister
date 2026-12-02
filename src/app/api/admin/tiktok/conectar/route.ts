import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { accountAuthUrl, adsAuthUrl, TIKTOK_OAUTH_STATE_COOKIE, TIKTOK_STATE_COOKIE_PATH, type TikTokFlow } from "@/features/tiktok/api";
import { tiktokRedirectUri, tiktokSetup } from "@/features/tiktok/server";

export const dynamic = "force-dynamic";

/** Inicia la autorización con TikTok. ?tipo=cuenta → cuenta de TikTok (orgánico); si no, anunciante (Ads). Solo admin. */
export async function GET(request: NextRequest) {
  const back = (qs: string) => NextResponse.redirect(new URL(`/admin/canales/tiktok?${qs}`, request.nextUrl.origin), 303);
  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/canales/tiktok", request.nextUrl.origin), 303);
  const setup = tiktokSetup();
  if (!setup.cfg) return back("error=config");
  if (!setup.keyReady) return back("error=llave");

  const flow: TikTokFlow = request.nextUrl.searchParams.get("tipo") === "cuenta" ? "account" : "ads";
  const state = crypto.randomBytes(32).toString("hex");
  const redirectUri = tiktokRedirectUri(request.nextUrl.origin);
  const url = flow === "ads" ? adsAuthUrl(setup.cfg, { redirectUri, state }) : accountAuthUrl(setup.cfg, { redirectUri, state, scopes: setup.accountScopes });
  const res = NextResponse.redirect(url, 303);
  res.cookies.set(TIKTOK_OAUTH_STATE_COOKIE, `${flow}.${state}`, { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: TIKTOK_STATE_COOKIE_PATH, maxAge: 600 });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
