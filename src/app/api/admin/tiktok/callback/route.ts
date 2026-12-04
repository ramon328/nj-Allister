import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionProfile, hasRole } from "@/lib/auth/session";
import { safeEqualHex } from "@/lib/auth/tokens";
import { createAdminClient } from "@/lib/supabase/admin";
import { exchangeAccountCode, exchangeAdsAuthCode, revokeAccountToken, revokeAdsToken, TikTokError, TIKTOK_OAUTH_STATE_COOKIE, TIKTOK_STATE_COOKIE_PATH } from "@/features/tiktok/api";
import { decryptTikTok, encryptTikTok, TIKTOK_TAG, tiktokRedirectUri, tiktokSetup } from "@/features/tiktok/server";

export const dynamic = "force-dynamic";

/**
 * TikTok vuelve aquí (misma URL para ambas autorizaciones):
 *  - anunciante: ?auth_code&state  → /oauth2/access_token/ (token + advertiser_ids)
 *  - cuenta de TikTok: ?code&state → /tt_user/oauth2/token/ (access + refresh + open_id)
 * El flujo sale de la cookie de estado. Los tokens se guardan cifrados.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const back = (qs: string) => {
    const res = NextResponse.redirect(new URL(`/admin/canales/tiktok?${qs}`, request.nextUrl.origin), 303);
    res.cookies.set(TIKTOK_OAUTH_STATE_COOKIE, "", { path: TIKTOK_STATE_COOKIE_PATH, maxAge: 0 });
    res.headers.set("Cache-Control", "no-store");
    return res;
  };

  const profile = await getSessionProfile();
  if (!hasRole(profile, ["admin", "superadmin"])) return NextResponse.redirect(new URL("/login?next=/admin/canales/tiktok", request.nextUrl.origin), 303);

  const [flow, expected] = (request.cookies.get(TIKTOK_OAUTH_STATE_COOKIE)?.value ?? "").split(".");
  if ((flow !== "ads" && flow !== "account") || !safeEqualHex(expected, params.get("state"))) return back("error=estado");
  if (params.get("error")) return back(`error=${params.get("error") === "access_denied" ? "cancelado" : "tiktok"}`);
  const code = params.get("auth_code") ?? params.get("code");
  if (!code || code.length > 2048) return back("error=cancelado");

  const { cfg } = tiktokSetup();
  if (!cfg) return back("error=config");
  const db = createAdminClient();
  const now = new Date().toISOString();

  try {
    if (flow === "ads") {
      const login = await exchangeAdsAuthCode(cfg, code);
      const { data: prev } = await db.from("tiktok_connection").select("ads_token_enc, advertiser_id").eq("id", true).maybeSingle();
      // Se mantiene el anunciante elegido si sigue autorizado; si hay uno solo, se elige solo.
      const keep = prev?.advertiser_id && login.advertiserIds.includes(prev.advertiser_id);
      const auto = !keep && login.advertiserIds.length === 1 ? login.advertiserIds[0] : null;
      const { error } = await db.from("tiktok_connection").upsert({
        id: true,
        ads_token_enc: encryptTikTok(login.token),
        ads_refresh_token_enc: login.refreshToken ? encryptTikTok(login.refreshToken) : null,
        ads_token_expires_at: login.expiresAt,
        ads_scopes: login.scopes,
        advertiser_ids: login.advertiserIds.slice(0, 200),
        ads_connected_at: now,
        ads_connected_by: profile.email,
        ads_needs_reconnect: false,
        ads_last_error: null,
        ...(keep ? {} : { advertiser_id: auto, advertiser_name: null, advertiser_currency: null }),
      });
      if (error) {
        console.error("[tiktok] guardar anunciante", error.message);
        await revokeAdsToken(cfg, login.token);
        return back("error=guardar");
      }
      const old = decryptTikTok(prev?.ads_token_enc);
      if (old && old !== login.token) await revokeAdsToken(cfg, old);
      revalidateTag(TIKTOK_TAG, { expire: 0 });
      console.log(`[tiktok] anunciante conectado (${login.advertiserIds.length} cuentas) por ${profile.email}`);
      return back(`conectado=ads${auto ? "&auto=1" : ""}`);
    }

    const login = await exchangeAccountCode(cfg, code, tiktokRedirectUri(request.nextUrl.origin));
    const { data: prev } = await db.from("tiktok_connection").select("account_token_enc, account_open_id").eq("id", true).maybeSingle();
    const { error } = await db.from("tiktok_connection").upsert({
      id: true,
      account_token_enc: encryptTikTok(login.token),
      account_refresh_token_enc: encryptTikTok(login.refreshToken),
      account_token_expires_at: login.expiresAt,
      account_refresh_expires_at: login.refreshExpiresAt,
      account_open_id: login.openId.slice(0, 200),
      account_scopes: login.scopes,
      account_connected_at: now,
      account_connected_by: profile.email,
      account_needs_reconnect: false,
      account_last_error: null,
      ...(prev?.account_open_id === login.openId ? {} : { account_username: null, account_display_name: null }),
    });
    if (error) {
      console.error("[tiktok] guardar cuenta", error.message);
      await revokeAccountToken(cfg, login.token);
      return back("error=guardar");
    }
    if (prev?.account_open_id && prev.account_open_id !== login.openId) {
      const old = decryptTikTok(prev.account_token_enc);
      if (old) await revokeAccountToken(cfg, old);
    }
    revalidateTag(TIKTOK_TAG, { expire: 0 });
    console.log(`[tiktok] cuenta de TikTok conectada por ${profile.email}`);
    return back("conectado=cuenta");
  } catch (e) {
    console.error("[tiktok] callback", e instanceof Error ? e.message : e);
    return back(`error=${e instanceof TikTokError && e.code === "bad_response" ? "token" : "tiktok"}`);
  }
}
