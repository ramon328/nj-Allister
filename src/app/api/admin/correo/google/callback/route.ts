import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { safeEqualHex } from "@/lib/auth/tokens";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret } from "@/lib/mail/crypto";
import { exchangeCode, GoogleError, googleRedirectUri, OAUTH_STATE_COOKIE, revokeToken } from "@/lib/mail/google";

export const dynamic = "force-dynamic";

/** Google vuelve aquí con ?code&state. Se guarda el refresh token cifrado y el correo. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const back = (qs: string) => {
    const res = NextResponse.redirect(new URL(`/admin/correo?${qs}`, request.nextUrl.origin), 303);
    res.cookies.set(OAUTH_STATE_COOKIE, "", { path: "/api/admin/correo/google", maxAge: 0 });
    res.headers.set("Cache-Control", "no-store");
    return res;
  };

  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/correo", request.nextUrl.origin), 303);

  const expected = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!safeEqualHex(expected, params.get("state"))) return back("error=estado");

  const googleError = params.get("error");
  if (googleError) return back(`error=${googleError === "access_denied" ? "cancelado" : "google"}`);
  const code = params.get("code");
  if (!code || code.length > 2048) return back("error=google");

  try {
    const { refreshToken, email, scopes } = await exchangeCode(code, googleRedirectUri(request.nextUrl.origin));
    if (!scopes.includes("https://www.googleapis.com/auth/gmail.send")) {
      await revokeToken(refreshToken);
      return back("error=permiso");
    }
    const db = createAdminClient();
    const { data: prev } = await db.from("mail_settings").select("google_refresh_token_enc").eq("id", true).maybeSingle();
    const { error } = await db
      .from("mail_settings")
      .upsert({ id: true, google_email: email, google_refresh_token_enc: encryptSecret(refreshToken), connected_at: new Date().toISOString(), needs_reconnect: false, last_error: null });
    if (error) {
      console.error("[google] guardar", error.message);
      await revokeToken(refreshToken);
      return back("error=guardar");
    }
    // Si había otra conexión, se revoca la anterior.
    if (prev?.google_refresh_token_enc) {
      try {
        const old = decryptSecret(prev.google_refresh_token_enc);
        if (old !== refreshToken) await revokeToken(old);
      } catch {
        /* token anterior ilegible: nada que revocar */
      }
    }
    console.log(`[google] correo conectado: ${email} por ${profile.email}`);
    return back("conectado=1");
  } catch (e) {
    console.error("[google] callback", e instanceof Error ? e.message : e);
    return back(`error=${e instanceof GoogleError && e.code === "bad_response" ? "token" : "google"}`);
  }
}
