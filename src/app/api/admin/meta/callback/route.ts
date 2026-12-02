import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { safeEqualHex } from "@/lib/auth/tokens";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret, META_KEY } from "@/lib/mail/crypto";
import { exchangeCodeForLongLivedToken, MetaError, META_OAUTH_STATE_COOKIE, META_STATE_COOKIE_PATH, revokeMetaToken } from "@/lib/meta/graph";
import { META_TAG, metaRedirectUri, metaSetup } from "@/features/meta/server";

export const dynamic = "force-dynamic";

/** Facebook vuelve aquí con ?code&state. Se canjea por un token de larga duración y se guarda cifrado. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const back = (qs: string) => {
    const res = NextResponse.redirect(new URL(`/admin/canales/meta?${qs}`, request.nextUrl.origin), 303);
    res.cookies.set(META_OAUTH_STATE_COOKIE, "", { path: META_STATE_COOKIE_PATH, maxAge: 0 });
    res.headers.set("Cache-Control", "no-store");
    return res;
  };

  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/canales/meta", request.nextUrl.origin), 303);

  const expected = request.cookies.get(META_OAUTH_STATE_COOKIE)?.value;
  if (!safeEqualHex(expected, params.get("state"))) return back("error=estado");
  if (params.get("error")) return back(`error=${params.get("error_reason") === "user_denied" || params.get("error") === "access_denied" ? "cancelado" : "meta"}`);
  const code = params.get("code");
  if (!code || code.length > 2048) return back("error=meta");

  const { cfg } = metaSetup();
  if (!cfg) return back("error=config");

  try {
    const login = await exchangeCodeForLongLivedToken(cfg, code, metaRedirectUri(request.nextUrl.origin));
    const db = createAdminClient();
    const { data: prev } = await db.from("meta_connection").select("access_token_enc, fb_user_id").eq("id", true).maybeSingle();
    const sameUser = prev?.fb_user_id === login.userId;
    const { error } = await db.from("meta_connection").upsert({
      id: true,
      fb_user_id: login.userId,
      fb_user_name: login.userName.slice(0, 200),
      access_token_enc: encryptSecret(login.token, META_KEY),
      token_expires_at: login.expiresAt,
      granted_scopes: login.scopes.slice(0, 60),
      connected_at: new Date().toISOString(),
      connected_by: profile.email,
      needs_reconnect: false,
      last_error: null,
      // Otro usuario de Facebook: los activos elegidos antes pueden no ser visibles para él.
      ...(sameUser ? {} : { business_id: null, business_name: null, ad_account_id: null, ad_account_name: null, ad_account_currency: null, page_id: null, page_name: null, ig_user_id: null, ig_username: null, pixel_id: null, pixel_name: null }),
    });
    if (error) {
      console.error("[meta] guardar", error.message);
      await revokeMetaToken(cfg, login.token);
      return back("error=guardar");
    }
    // Conexión anterior de otro usuario: se le quita la autorización (mismo usuario: el token nuevo la reemplaza).
    if (prev?.access_token_enc && !sameUser) {
      try {
        await revokeMetaToken(cfg, decryptSecret(prev.access_token_enc, META_KEY));
      } catch {
        /* token anterior ilegible: nada que revocar */
      }
    }
    revalidateTag(META_TAG, { expire: 0 });
    console.log(`[meta] conectado: ${login.userName} (${login.userId}) por ${profile.email}`);
    return back("conectado=1");
  } catch (e) {
    console.error("[meta] callback", e instanceof Error ? e.message : e);
    return back(`error=${e instanceof MetaError && e.code === "bad_response" ? "token" : "meta"}`);
  }
}
