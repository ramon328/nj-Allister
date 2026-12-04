"use server";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import type { FormState } from "@/lib/form-state";
import { revokeAccountToken, revokeAdsToken } from "./api";
import { cachedAdvertisers, decryptTikTok, TIKTOK_TAG, tiktokErrorMessage, tiktokSetup } from "./server";

const PATH = "/admin/canales/tiktok";

function done(message: string): FormState {
  revalidateTag(TIKTOK_TAG, { expire: 0 });
  revalidatePath(PATH);
  return { status: "success", message };
}

/** Elige la cuenta publicitaria (debe estar entre las autorizadas por el token). */
export async function selectTikTokAdvertiser(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = z.string().regex(/^[0-9]{1,30}$/).safeParse(formData.get("advertiser_id"));
  if (!parsed.success) return { status: "error", message: "Elige una cuenta publicitaria." };
  let list;
  try {
    list = await cachedAdvertisers();
  } catch (e) {
    return { status: "error", message: tiktokErrorMessage(e) };
  }
  const adv = list.find((a) => a.id === parsed.data);
  if (!adv) return { status: "error", message: "Esa cuenta no está autorizada para la app. Reconecta TikTok." };
  const { error } = await createAdminClient().from("tiktok_connection").update({ advertiser_id: adv.id, advertiser_name: adv.name.slice(0, 200), advertiser_currency: adv.currency?.slice(0, 8) ?? null }).eq("id", true);
  if (error) return { status: "error", message: "No se pudo guardar. Intenta de nuevo." };
  return done(`Cuenta publicitaria: ${adv.name}.`);
}

/** Desconecta el anunciante (ads) o la cuenta de TikTok (orgánico) y revoca el token en TikTok. */
export async function disconnectTikTok(flow: "ads" | "account"): Promise<FormState> {
  const me = await assertAdmin();
  if (flow !== "ads" && flow !== "account") return { status: "error", message: "Conexión inválida." };
  const db = createAdminClient();
  const { data } = await db.from("tiktok_connection").select("ads_token_enc, account_token_enc").eq("id", true).maybeSingle();
  const { cfg } = tiktokSetup();
  const token = decryptTikTok(flow === "ads" ? data?.ads_token_enc : data?.account_token_enc);
  if (cfg && token) await (flow === "ads" ? revokeAdsToken(cfg, token) : revokeAccountToken(cfg, token));
  const patch =
    flow === "ads"
      ? { ads_token_enc: null, ads_refresh_token_enc: null, ads_token_expires_at: null, ads_scopes: [], advertiser_ids: [], advertiser_id: null, advertiser_name: null, advertiser_currency: null, ads_connected_at: null, ads_connected_by: null, ads_needs_reconnect: false, ads_last_error: null }
      : { account_token_enc: null, account_refresh_token_enc: null, account_token_expires_at: null, account_refresh_expires_at: null, account_open_id: null, account_username: null, account_display_name: null, account_scopes: [], account_connected_at: null, account_connected_by: null, account_needs_reconnect: false, account_last_error: null };
  const { error } = await db.from("tiktok_connection").update(patch).eq("id", true);
  if (error) return { status: "error", message: "No se pudo desconectar. Intenta de nuevo." };
  console.log(`[tiktok] ${flow === "ads" ? "anunciante" : "cuenta"} desconectado por ${me.email}`);
  return done("Desconectado.");
}

/** Fuerza a volver a consultar a TikTok (salta la caché de 5 min). */
export async function refreshTikTok(): Promise<FormState> {
  await assertAdmin();
  return done("Datos actualizados.");
}
