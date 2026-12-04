import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { metaAuthUrl, META_OAUTH_STATE_COOKIE, META_STATE_COOKIE_PATH } from "@/lib/meta/graph";
import { metaRedirectUri, metaSetup } from "@/features/meta/server";

export const dynamic = "force-dynamic";

/** Inicia "Conectar con Meta" (Facebook Login). Solo admin. */
export async function GET(request: NextRequest) {
  const back = (qs: string) => NextResponse.redirect(new URL(`/admin/canales/meta?${qs}`, request.nextUrl.origin), 303);
  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/canales/meta", request.nextUrl.origin), 303);
  const setup = metaSetup();
  if (!setup.cfg) return back(`error=config`);
  if (!setup.keyReady) return back("error=llave");

  const state = crypto.randomBytes(32).toString("hex");
  const res = NextResponse.redirect(metaAuthUrl(setup.cfg, { redirectUri: metaRedirectUri(request.nextUrl.origin), state, scopes: setup.scopes, configId: process.env.META_CONFIG_ID ?? null }), 303);
  res.cookies.set(META_OAUTH_STATE_COOKIE, state, { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: META_STATE_COOKIE_PATH, maxAge: 600 });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
