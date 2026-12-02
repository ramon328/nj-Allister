/* Contrato de eventos de e-commerce y su traducción a cada plataforma (Meta Pixel, TikTok Pixel, GA4).
   Puro (sin DOM ni servidor): lo usan el navegador (track.ts), el servidor (server-payloads.ts) y las pruebas. */

export const TRACK_EVENTS = ["ViewContent", "AddToCart", "InitiateCheckout", "Purchase"] as const;
export type TrackEvent = (typeof TRACK_EVENTS)[number];

export type TrackItem = {
  /** Mismo id que el catálogo (/feeds/*): SKU o, si no hay, el id del producto. */
  id: string;
  name?: string;
  /** Precio unitario en CLP (entero). */
  price: number;
  quantity: number;
};

export type TrackPayload = {
  items: TrackItem[];
  /** Total en CLP (entero). */
  value: number;
  currency?: "CLP";
  /** Deduplicación navegador ↔ servidor (mismo id en el pixel y en la API). */
  eventId?: string;
  orderId?: string;
};

/** Id del catálogo para un producto: el feed usa `sku || id`, los eventos deben coincidir. */
export const contentId = (sku: string | null | undefined, productId: string) => (sku && sku.trim() ? sku.trim() : productId);

/** event_id compartido entre el Purchase del navegador y el de las APIs de servidor. */
export const purchaseEventId = (orderId: string) => `purchase-${orderId}`;

const numItems = (p: TrackPayload) => p.items.reduce((n, i) => n + i.quantity, 0);

/* --------------------------------- Meta --------------------------------- */

export type MetaCustomData = {
  content_ids: string[];
  content_type: "product";
  contents: { id: string; quantity: number; item_price: number }[];
  value: number;
  currency: string;
  num_items: number;
  content_name?: string;
  order_id?: string;
};

export function toMetaCustomData(p: TrackPayload): MetaCustomData {
  const out: MetaCustomData = {
    content_ids: p.items.map((i) => i.id),
    content_type: "product",
    contents: p.items.map((i) => ({ id: i.id, quantity: i.quantity, item_price: i.price })),
    value: p.value,
    currency: p.currency ?? "CLP",
    num_items: numItems(p),
  };
  if (p.items.length === 1 && p.items[0].name) out.content_name = p.items[0].name;
  if (p.orderId) out.order_id = p.orderId;
  return out;
}

/* -------------------------------- TikTok -------------------------------- */

/** Nombres estándar de TikTok: la compra es "CompletePayment" (en el pixel y en la Events API). */
export const TIKTOK_EVENT: Record<TrackEvent, string> = {
  ViewContent: "ViewContent",
  AddToCart: "AddToCart",
  InitiateCheckout: "InitiateCheckout",
  Purchase: "CompletePayment",
};

export type TikTokProperties = {
  contents: { content_id: string; content_type: "product"; content_name?: string; quantity: number; price: number }[];
  content_type: "product";
  value: number;
  currency: string;
  order_id?: string;
};

export function toTikTokProperties(p: TrackPayload): TikTokProperties {
  const out: TikTokProperties = {
    contents: p.items.map((i) => ({ content_id: i.id, content_type: "product", ...(i.name ? { content_name: i.name } : {}), quantity: i.quantity, price: i.price })),
    content_type: "product",
    value: p.value,
    currency: p.currency ?? "CLP",
  };
  if (p.orderId) out.order_id = p.orderId;
  return out;
}

/* --------------------------------- GA4 ---------------------------------- */

export const GA4_EVENT: Record<TrackEvent, string> = {
  ViewContent: "view_item",
  AddToCart: "add_to_cart",
  InitiateCheckout: "begin_checkout",
  Purchase: "purchase",
};

export type Ga4Params = {
  currency: string;
  value: number;
  items: { item_id: string; item_name?: string; price: number; quantity: number }[];
  transaction_id?: string;
};

export function toGa4Params(p: TrackPayload): Ga4Params {
  const out: Ga4Params = {
    currency: p.currency ?? "CLP",
    value: p.value,
    items: p.items.map((i) => ({ item_id: i.id, ...(i.name ? { item_name: i.name } : {}), price: i.price, quantity: i.quantity })),
  };
  if (p.orderId) out.transaction_id = p.orderId;
  return out;
}
