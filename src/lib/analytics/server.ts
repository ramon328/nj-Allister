import "server-only";
import { after } from "next/server";
import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp } from "@/lib/auth/tokens";
import { publicEnv } from "@/lib/env";
import { parseTracking, resolvePixels } from "@/features/channels/schemas";
import { CLICK_COOKIE, FIRST_TOUCH_COOKIE, decodeCookie, fbcFrom, type ClickIds, type FirstTouch } from "./attribution";
import { EMPTY_ATTRIBUTION, buildMetaPurchase, buildTikTokPurchase, type PurchaseContext } from "./server-payloads";

/* Lado servidor de la medición:
   1) captureOrderAttribution: al crear el pedido copia cookies (UTM, fbp/fbc, ttclid/ttp) + IP/UA a order_attribution.
   2) queuePurchaseEvents: tras confirmar el pago envía Purchase a Meta Conversions API y TikTok Events API.
   Todo es best-effort: nunca lanza, tiene timeout y deja log. Un fallo aquí jamás afecta un pago. */

const TIMEOUT_MS = 5000;
const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION?.trim() || "v24.0";
const s = (v: string | undefined | null, max: number) => (v ? v.slice(0, max) : null);

/** Llamar justo después de crear el pedido (dentro de la Server Action del checkout). */
export async function captureOrderAttribution(orderId: string): Promise<void> {
  try {
    const [jar, h, ip] = await Promise.all([cookies(), headers(), clientIp()]);
    const ft = decodeCookie<FirstTouch>(jar.get(FIRST_TOUCH_COOKIE)?.value);
    const click = decodeCookie<ClickIds>(jar.get(CLICK_COOKIE)?.value);
    const fbp = jar.get("_fbp")?.value;
    const { error } = await createAdminClient()
      .from("order_attribution")
      .upsert({
        order_id: orderId,
        utm_source: s(ft?.utm_source, 200),
        utm_medium: s(ft?.utm_medium, 200),
        utm_campaign: s(ft?.utm_campaign, 200),
        utm_content: s(ft?.utm_content, 200),
        utm_term: s(ft?.utm_term, 200),
        referrer: s(ft?.referrer, 300),
        landing_path: s(ft?.landing_path, 300),
        first_seen_at: ft?.ts ? new Date(ft.ts).toISOString() : null,
        fbp: fbp && /^fb\.\d\.\d+\.\d+$/.test(fbp) ? fbp : null,
        fbc: fbcFrom(jar.get("_fbc")?.value, click),
        ttclid: s(click?.ttclid, 500),
        ttp: s(jar.get("_ttp")?.value, 300),
        gclid: s(click?.gclid, 500),
        client_ip: ip && ip !== "local" ? ip.slice(0, 64) : null,
        user_agent: s(h.get("user-agent"), 600),
      });
    if (error) console.error("[tracking] atribución", orderId, error.message);
  } catch (e) {
    console.error("[tracking] atribución", orderId, e instanceof Error ? e.message : e);
  }
}

async function post(label: string, url: string, body: unknown, extraHeaders: Record<string, string> = {}): Promise<void> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...extraHeaders },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const text = (await res.text()).slice(0, 400);
    // TikTok responde 200 con { code != 0 } cuando falla.
    const tiktokFailed = label === "tiktok" && /"code"\s*:\s*[1-9]/.test(text);
    if (!res.ok || tiktokFailed) console.error(`[tracking] ${label} Purchase rechazado (${res.status}): ${text}`);
    else console.log(`[tracking] ${label} Purchase enviado`);
  } catch (e) {
    console.error(`[tracking] ${label} Purchase no enviado:`, e instanceof Error ? e.message : e);
  }
}

/** Envía la compra a las APIs configuradas. Exportado para pruebas/reintentos manuales. */
export async function sendPurchaseEvents(orderId: string): Promise<void> {
  try {
    const metaToken = process.env.META_CAPI_TOKEN?.trim();
    const tiktokToken = process.env.TIKTOK_EVENTS_TOKEN?.trim();
    if (!metaToken && !tiktokToken) return;

    const admin = createAdminClient();
    const [settingsRes, orderRes, itemsRes, attrRes] = await Promise.all([
      admin.from("site_settings").select("tracking").eq("id", 1).maybeSingle(),
      admin.from("orders").select("id, total_clp, guest_email, guest_phone").eq("id", orderId).maybeSingle(),
      admin.from("order_items").select("product_id, sku, name, unit_price_clp, quantity").eq("order_id", orderId),
      admin.from("order_attribution").select("fbp, fbc, ttclid, ttp, client_ip, user_agent").eq("order_id", orderId).maybeSingle(),
    ]);
    const order = orderRes.data;
    if (!order) return;
    const tracking = parseTracking(settingsRes.data?.tracking);
    const pixels = resolvePixels(tracking, process.env);
    const ctx: PurchaseContext = {
      order,
      lines: itemsRes.data ?? [],
      attribution: attrRes.data ?? EMPTY_ATTRIBUTION,
      siteUrl: publicEnv.siteUrl,
      eventTime: Math.floor(Date.now() / 1000),
    };

    const jobs: Promise<void>[] = [];
    if (metaToken && pixels.meta) {
      const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${pixels.meta}/events?access_token=${encodeURIComponent(metaToken)}`;
      jobs.push(post("meta", url, buildMetaPurchase(ctx, tracking.meta_test_event_code)));
    }
    if (tiktokToken && pixels.tiktok) {
      jobs.push(post("tiktok", "https://business-api.tiktok.com/open_api/v1.3/event/track/", buildTikTokPurchase(ctx, pixels.tiktok, tracking.tiktok_test_event_code), { "Access-Token": tiktokToken }));
    }
    await Promise.all(jobs);
  } catch (e) {
    console.error("[tracking] Purchase", orderId, e instanceof Error ? e.message : e);
  }
}

/**
 * Programa el envío para después de responder (webhook/página no esperan a Meta/TikTok).
 * Fuera de un request (scripts) no hay `after`: se envía en el momento, igual sin lanzar.
 */
export async function queuePurchaseEvents(orderId: string): Promise<void> {
  try {
    after(() => sendPurchaseEvents(orderId));
  } catch {
    await sendPurchaseEvents(orderId);
  }
}
