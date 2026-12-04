import { purchaseEventId, toMetaCustomData, toTikTokProperties, contentId, TIKTOK_EVENT, type TrackPayload } from "./events";
import { hashedEmail, metaHashedPhone, sha256, tiktokHashedPhone } from "./hash";

/* Cuerpos de las APIs de servidor (Meta Conversions API y TikTok Events API 2.0) para una compra.
   Puro: sin red ni base de datos, para poder probarlo. El envío está en server.ts. */

export type PurchaseOrder = { id: string; total_clp: number; guest_email: string; guest_phone: string };
export type PurchaseLine = { product_id: string; sku: string; name: string; unit_price_clp: number; quantity: number };
export type OrderAttribution = {
  fbp: string | null;
  fbc: string | null;
  ttclid: string | null;
  ttp: string | null;
  client_ip: string | null;
  user_agent: string | null;
};
export const EMPTY_ATTRIBUTION: OrderAttribution = { fbp: null, fbc: null, ttclid: null, ttp: null, client_ip: null, user_agent: null };

export type PurchaseContext = {
  order: PurchaseOrder;
  lines: PurchaseLine[];
  attribution: OrderAttribution;
  /** URL pública de la tienda (sin / final). */
  siteUrl: string;
  /** Segundos Unix. */
  eventTime: number;
};

/** Quita claves undefined/null/"" y arreglos vacíos (las APIs rechazan algunos vacíos). */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v) && (v.length === 0 || v.every((x) => x === undefined))) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

const realIp = (ip: string | null) => (ip && ip !== "local" ? ip : undefined);

export function purchasePayload(ctx: PurchaseContext): TrackPayload {
  return {
    items: ctx.lines.map((l) => ({ id: contentId(l.sku, l.product_id), name: l.name, price: l.unit_price_clp, quantity: l.quantity })),
    value: ctx.order.total_clp,
    currency: "CLP",
    eventId: purchaseEventId(ctx.order.id),
    orderId: ctx.order.id,
  };
}

/** POST https://graph.facebook.com/{version}/{pixel_id}/events */
export function buildMetaPurchase(ctx: PurchaseContext, testEventCode?: string) {
  const p = purchasePayload(ctx);
  const em = hashedEmail(ctx.order.guest_email);
  const ph = metaHashedPhone(ctx.order.guest_phone);
  const a = ctx.attribution;
  const userData = compact({
    em: em ? [em] : undefined,
    ph: ph ? [ph] : undefined,
    external_id: em ? [em] : undefined,
    country: [sha256("cl")],
    fbp: a.fbp ?? undefined,
    fbc: a.fbc ?? undefined,
    client_ip_address: realIp(a.client_ip),
    client_user_agent: a.user_agent ?? undefined,
  });
  return compact({
    data: [
      {
        event_name: "Purchase",
        event_time: ctx.eventTime,
        event_id: p.eventId,
        action_source: "website",
        event_source_url: `${ctx.siteUrl}/pedido/${ctx.order.id}`,
        user_data: userData,
        custom_data: toMetaCustomData(p),
      },
    ],
    test_event_code: testEventCode || undefined,
  });
}

/** POST https://business-api.tiktok.com/open_api/v1.3/event/track/ (header Access-Token). */
export function buildTikTokPurchase(ctx: PurchaseContext, pixelCode: string, testEventCode?: string) {
  const p = purchasePayload(ctx);
  const email = hashedEmail(ctx.order.guest_email);
  const a = ctx.attribution;
  return compact({
    event_source: "web",
    event_source_id: pixelCode,
    test_event_code: testEventCode || undefined,
    data: [
      {
        event: TIKTOK_EVENT.Purchase,
        event_time: ctx.eventTime,
        event_id: p.eventId,
        user: compact({
          email,
          phone: tiktokHashedPhone(ctx.order.guest_phone),
          external_id: email,
          ttclid: a.ttclid ?? undefined,
          ttp: a.ttp ?? undefined,
          ip: realIp(a.client_ip),
          user_agent: a.user_agent ?? undefined,
        }),
        page: { url: `${ctx.siteUrl}/pedido/${ctx.order.id}` },
        properties: toTikTokProperties(p),
      },
    ],
  });
}
