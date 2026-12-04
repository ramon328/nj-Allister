import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { safeEqualHex } from "@/lib/auth/tokens";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret, GOOGLE_KEY } from "@/lib/mail/crypto";
import { exchangeCode, GoogleError, googleRedirectUri, revokeToken } from "@/lib/mail/google";
import { GOOGLE_CALLBACK_PATH, GOOGLE_OAUTH_STATE_COOKIE, GOOGLE_STATE_COOKIE_PATH, MERCHANT_SCOPE } from "@/lib/google/merchant";
import { GOOGLE_TAG } from "@/features/google/server";

export const dynamic = "force-dynamic";

/** Google vuelve aquí con ?code&state. Se canjea por un refresh token y se guarda cifrado. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const back = (qs: string) => {
    const res = NextResponse.redirect(new URL(`/admin/canales/google?${qs}`, request.nextUrl.origin), 303);
    res.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, "", { path: GOOGLE_STATE_COOKIE_PATH, maxAge: 0 });
    res.headers.set("Cache-Control", "no-store");
    return res;
  };

  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/canales/google", request.nextUrl.origin), 303);

  const expected = request.cookies.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;
  if (!safeEqualHex(expected, params.get("state"))) return back("error=estado");
  if (params.get("error")) return back(`error=${params.get("error") === "access_denied" ? "cancelado" : "google"}`);
  const code = params.get("code");
  if (!code || code.length > 2048) return back("error=google");

  try {
    const login = await exchangeCode(code, googleRedirectUri(request.nextUrl.origin, GOOGLE_CALLBACK_PATH));
    // Sin el permiso de Merchant Center (el usuario lo desmarcó) la conexión no sirve.
    if (!login.scopes.includes(MERCHANT_SCOPE)) {
      await revokeToken(login.refreshToken);
      return back("error=permiso");
    }
    const db = createAdminClient();
    const { data: prev } = await db.from("google_connection").select("refresh_token_enc, email").eq("id", true).maybeSingle();
    const sameUser = prev?.email === login.email;
    const { error } = await db.from("google_connection").upsert({
      id: true,
      email: login.email.slice(0, 254),
      refresh_token_enc: encryptSecret(login.refreshToken, GOOGLE_KEY),
      granted_scopes: login.scopes.slice(0, 40),
      connected_at: new Date().toISOString(),
      connected_by: profile.email,
      needs_reconnect: false,
      last_error: null,
      // Otra cuenta de Google: la cuenta de Merchant Center elegida antes puede no ser visible para ella.
      ...(sameUser ? {} : { merchant_id: null, merchant_name: null, datasource_id: null, datasource_name: null }),
    });
    if (error) {
      console.error("[google] guardar", error.message);
      await revokeToken(login.refreshToken);
      return back("error=guardar");
    }
    if (prev?.refresh_token_enc && !sameUser) {
      try {
        await revokeToken(decryptSecret(prev.refresh_token_enc, GOOGLE_KEY));
      } catch {
        /* token anterior ilegible: nada que revocar */
      }
    }
    revalidateTag(GOOGLE_TAG, { expire: 0 });
    console.log(`[google] conectado: ${login.email} por ${profile.email}`);
    return back("conectado=1");
  } catch (e) {
    console.error("[google] callback", e instanceof Error ? e.message : e);
    return back(`error=${e instanceof GoogleError && e.code === "bad_response" ? "token" : "google"}`);
  }
}
