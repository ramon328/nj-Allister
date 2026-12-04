"use server";

import { z } from "zod";
import { revalidatePath, revalidateTag } from "next/cache";
import { assertAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import type { Json } from "@/lib/supabase/database.types";
import { revokeToken } from "@/lib/mail/google";
import { createFeedDataSource, FEED_PATH, fetchDataSourceNow, listDataSources, registerGcp } from "@/lib/google/merchant";
import { cachedDataSources, cachedMerchantAccounts, getGoogleConnection, getGoogleRefreshToken, GOOGLE_TAG, googleErrorMessage, withGoogleToken } from "./server";

export type GoogleActionResult = { ok: boolean; message: string };

const PATH = "/admin/canales/google";

async function admin() {
  try {
    return await assertAdmin();
  } catch {
    return null;
  }
}

function refresh() {
  revalidateTag(GOOGLE_TAG, { expire: 0 });
  revalidatePath(PATH);
  revalidatePath("/admin/canales");
}

async function audit(me: { id: string; email: string }, tool: string, summary: string, args: Json, ok: boolean, result: Json) {
  const { error } = await createAdminClient().from("admin_audit_log").insert({ user_id: me.id, user_email: me.email, source: "panel", tool, summary: summary.slice(0, 300), args, ok, result });
  if (error) console.error("[google] auditoría", error.message);
}

/** Revoca el acceso en Google y borra el token y la cuenta elegida. */
export async function disconnectGoogle(): Promise<GoogleActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const token = await getGoogleRefreshToken();
  if (token) await revokeToken(token);
  const { error } = await createAdminClient()
    .from("google_connection")
    .update({ email: null, refresh_token_enc: null, granted_scopes: [], connected_at: null, connected_by: null, needs_reconnect: false, last_error: null, merchant_id: null, merchant_name: null, datasource_id: null, datasource_name: null })
    .eq("id", true);
  if (error) return { ok: false, message: "No se pudo desconectar. Intenta de nuevo." };
  refresh();
  console.log(`[google] desconectado por ${me.email}`);
  return { ok: true, message: "Google desconectado." };
}

const accountSchema = z.object({ merchant_id: z.string().trim().regex(/^\d{1,20}$/, "Elige una cuenta."), datasource_id: z.union([z.literal(""), z.string().trim().regex(/^\d{1,30}$/)]).default("") });

/** Guarda la cuenta de Merchant Center (y opcionalmente una fuente de datos existente). Los nombres vienen de Google. */
export async function saveMerchantAccount(input: unknown): Promise<GoogleActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const parsed = accountSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Selección inválida." };
  const v = parsed.data;
  try {
    const account = (await cachedMerchantAccounts()).find((a) => a.id === v.merchant_id);
    if (!account) return { ok: false, message: "La cuenta ya no está disponible para el usuario conectado. Recarga la página." };
    let ds: { id: string; name: string } | null = null;
    if (v.datasource_id) {
      ds = (await cachedDataSources(account.id)).find((d) => d.id === v.datasource_id) ?? null;
      if (!ds) return { ok: false, message: "La fuente de datos no pertenece a esa cuenta." };
    }
    const { error } = await createAdminClient()
      .from("google_connection")
      .update({ merchant_id: account.id, merchant_name: account.name.slice(0, 200), datasource_id: ds?.id ?? null, datasource_name: ds?.name.slice(0, 200) ?? null })
      .eq("id", true);
    if (error) {
      console.error("[google] cuenta", error.message);
      return { ok: false, message: "No se pudo guardar. Intenta de nuevo." };
    }
    refresh();
    return { ok: true, message: "Cuenta guardada." };
  } catch (e) {
    return { ok: false, message: googleErrorMessage(e) };
  }
}

/** Registra el proyecto de Google Cloud en la cuenta (paso único que exige la Merchant API). */
export async function registerMerchantProject(input: unknown): Promise<GoogleActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const parsed = z.object({ merchant_id: z.string().trim().regex(/^\d{1,20}$/) }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Cuenta inválida." };
  const { conn } = await getGoogleConnection();
  if (!conn?.hasToken || !conn.email) return { ok: false, message: "Conecta Google primero." };
  try {
    await withGoogleToken((t) => registerGcp(t, parsed.data.merchant_id, conn.email as string));
    await audit(me, "google_registrar_proyecto", `Registró el proyecto de Google Cloud en Merchant Center ${parsed.data.merchant_id}`, { merchant_id: parsed.data.merchant_id }, true, {});
    refresh();
    return { ok: true, message: "Proyecto registrado. Google tarda hasta 5 minutos en activarlo; luego recarga la página." };
  } catch (e) {
    const message = /ALREADY_REGISTERED|already registered/i.test(e instanceof Error ? e.message : "") ? "El proyecto ya estaba registrado. Si sigue fallando, espera unos minutos." : googleErrorMessage(e);
    return { ok: /ya estaba/.test(message), message };
  }
}

/** Crea en Merchant Center la fuente de datos que descarga el feed de la tienda todos los días, y la deja elegida. */
export async function createMerchantFeed(): Promise<GoogleActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const { conn } = await getGoogleConnection();
  if (!conn?.hasToken) return { ok: false, message: "Conecta Google primero." };
  if (!conn.merchant_id) return { ok: false, message: "Elige la cuenta de Merchant Center primero." };
  const merchantId = conn.merchant_id;
  const fetchUri = `${publicEnv.siteUrl}${FEED_PATH}`;
  if (!fetchUri.startsWith("https://")) return { ok: false, message: "El feed solo se puede registrar desde el sitio publicado (https)." };
  try {
    const existing = (await withGoogleToken((t) => listDataSources(t, merchantId))).find((d) => d.fetchUri === fetchUri);
    const ds = existing ?? (await withGoogleToken((t) => createFeedDataSource(t, merchantId, fetchUri)));
    const { error } = await createAdminClient().from("google_connection").update({ datasource_id: ds.id, datasource_name: ds.name.slice(0, 200) }).eq("id", true);
    if (error) return { ok: false, message: "La fuente se creó en Google pero no se pudo guardar aquí. Recarga y elígela." };
    await audit(me, "google_crear_feed", existing ? `Vinculó la fuente de datos existente ${ds.id}` : `Creó la fuente de datos ${ds.id} con el feed de la tienda`, { merchant_id: merchantId, fetch_uri: fetchUri }, true, { datasource_id: ds.id });
    refresh();
    return { ok: true, message: existing ? "Ya existía una fuente con el feed de la tienda: quedó vinculada." : "Listo: Merchant Center descargará el catálogo todos los días a las 03:00." };
  } catch (e) {
    const message = googleErrorMessage(e);
    await audit(me, "google_crear_feed", "Falló crear la fuente de datos en Merchant Center", { merchant_id: merchantId }, false, { error: message.slice(0, 300) });
    return { ok: false, message };
  }
}

/** Pide a Google descargar el feed ahora (máx. 3 por día por admin). */
export async function fetchMerchantFeedNow(): Promise<GoogleActionResult> {
  const me = await admin();
  if (!me) return { ok: false, message: "No tienes permiso." };
  const { conn } = await getGoogleConnection();
  if (!conn?.merchant_id || !conn.datasource_id) return { ok: false, message: "Primero crea o elige la fuente de datos." };
  const { data: allowed } = await createAdminClient().rpc("rate_allow", { p_key: `gmc_fetch:${me.id}`, p_max: 2, p_window_min: 60, p_max_day: 3 });
  if (allowed !== true) return { ok: false, message: "Ya pediste varias descargas hoy. Google lo descarga solo cada día." };
  try {
    await withGoogleToken((t) => fetchDataSourceNow(t, conn.merchant_id as string, conn.datasource_id as string));
    refresh();
    return { ok: true, message: "Google está descargando el catálogo. Los resultados aparecen en unos minutos." };
  } catch (e) {
    return { ok: false, message: googleErrorMessage(e) };
  }
}
