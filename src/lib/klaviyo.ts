import "server-only";

/* Klaviyo (email marketing) por su API REST, sin SDK.
   - Eventos de pedido ("Started Checkout", "Placed Order", "Ordered Product", "Fulfilled Order", "Cancelled Order")
     con los nombres y propiedades estándar que esperan los flujos prearmados de Klaviyo.
   - Suscripción a lista SOLO con consentimiento explícito (subscribeToList).
   - Prueba de conexión (GET /api/accounts).
   Sin KLAVIYO_PRIVATE_KEY todo es no-op. Los envíos de pedido nunca lanzan: timeout + console.error. */

export const KLAVIYO_API = "https://a.klaviyo.com/api";
/** Revisión de la API (developers.klaviyo.com → API reference, encabezado `revision`). */
export const KLAVIYO_REVISION = "2026-10-15";
const TIMEOUT_MS = 5000;
const BRAND = "Allister Eyewear";

export type KlaviyoConfig = { privateKey: string; siteId: string | null; listId: string | null };

type Env = Record<string, string | undefined>;

/** null si falta la llave privada (integración apagada). */
export function klaviyoConfig(env: Env = process.env): KlaviyoConfig | null {
  const privateKey = env.KLAVIYO_PRIVATE_KEY?.trim();
  if (!privateKey) return null;
  return { privateKey, siteId: env.NEXT_PUBLIC_KLAVIYO_SITE_ID?.trim() || null, listId: env.KLAVIYO_LIST_ID?.trim() || null };
}

export class KlaviyoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "KlaviyoError";
  }
}

export type KlaviyoJson = string | number | boolean | null | KlaviyoJson[] | { [key: string]: KlaviyoJson };

function errorDetail(json: unknown): string | null {
  if (!json || typeof json !== "object" || !("errors" in json) || !Array.isArray(json.errors)) return null;
  const first: unknown = json.errors[0];
  if (!first || typeof first !== "object") return null;
  const detail = "detail" in first && typeof first.detail === "string" ? first.detail : null;
  const title = "title" in first && typeof first.title === "string" ? first.title : null;
  return detail ?? title;
}

/** Llamada autenticada. Lanza KlaviyoError si la respuesta no es 2xx. */
export async function klaviyoRequest(cfg: KlaviyoConfig, path: string, init: { method: "GET" | "POST"; body?: KlaviyoJson } = { method: "GET" }): Promise<unknown> {
  const res = await fetch(`${KLAVIYO_API}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Klaviyo-API-Key ${cfg.privateKey}`,
      revision: KLAVIYO_REVISION,
      accept: "application/vnd.api+json",
      ...(init.body !== undefined ? { "content-type": "application/vnd.api+json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) throw new KlaviyoError(errorDetail(json) ?? `Klaviyo respondió ${res.status}`, res.status);
  return json;
}

/* -------------------------------- Perfiles ------------------------------- */

export type KlaviyoProfile = {
  email: string;
  phone_number?: string;
  first_name?: string;
  last_name?: string;
  location?: { address1?: string; address2?: string; city?: string; region?: string; zip?: string; country?: string };
};

/** Celular chileno a E.164 (+569XXXXXXXX). Klaviyo rechaza el evento completo si el teléfono no es válido: ante la duda, null. */
export function normalizeChilePhone(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  if (/^569\d{8}$/.test(d)) return `+${d}`;
  if (/^9\d{8}$/.test(d)) return `+56${d}`;
  return null;
}

export function splitName(full: string | null | undefined): { first_name?: string; last_name?: string } {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  return parts.length === 1 ? { first_name: parts[0] } : { first_name: parts[0], last_name: parts.slice(1).join(" ") };
}

function profileJson(p: KlaviyoProfile): KlaviyoJson {
  const attributes: { [key: string]: KlaviyoJson } = { email: p.email };
  if (p.phone_number) attributes.phone_number = p.phone_number;
  if (p.first_name) attributes.first_name = p.first_name;
  if (p.last_name) attributes.last_name = p.last_name;
  if (p.location) {
    const loc: { [key: string]: KlaviyoJson } = {};
    for (const [k, v] of Object.entries(p.location)) if (v) loc[k] = v;
    if (Object.keys(loc).length) attributes.location = loc;
  }
  return { data: { type: "profile", attributes } };
}

/* --------------------------------- Eventos -------------------------------- */

export type KlaviyoEvent = {
  metric: string;
  profile: KlaviyoProfile;
  properties: { [key: string]: KlaviyoJson };
  /** Valor monetario (CLP, entero). */
  value?: number;
  /** Deduplicación en Klaviyo: el mismo unique_id no se registra dos veces. */
  uniqueId?: string;
  time?: string;
};

/** Cuerpo de POST /api/events (Create Event). */
export function eventBody(e: KlaviyoEvent): KlaviyoJson {
  const attributes: { [key: string]: KlaviyoJson } = {
    properties: e.properties,
    metric: { data: { type: "metric", attributes: { name: e.metric } } },
    profile: profileJson(e.profile),
  };
  if (e.value !== undefined) {
    attributes.value = e.value;
    attributes.value_currency = "CLP";
  }
  if (e.uniqueId) attributes.unique_id = e.uniqueId;
  if (e.time) attributes.time = e.time;
  return { data: { type: "event", attributes } };
}

export async function createEvent(cfg: KlaviyoConfig, e: KlaviyoEvent): Promise<void> {
  await klaviyoRequest(cfg, "/events", { method: "POST", body: eventBody(e) });
}

/** Envía varios eventos sin lanzar nunca (un fallo de Klaviyo jamás afecta un pedido o pago). */
export async function sendKlaviyoEvents(cfg: KlaviyoConfig | null, events: KlaviyoEvent[]): Promise<void> {
  if (!cfg || !events.length) return;
  for (const e of events) {
    try {
      await createEvent(cfg, e);
    } catch (err) {
      console.error(`[klaviyo] ${e.metric} no enviado:`, err instanceof Error ? err.message : err);
    }
  }
}

/* ------------------------------ Suscripciones ----------------------------- */

/**
 * Suscribe a email marketing y agrega a la lista. Usar SOLO cuando la persona marcó explícitamente
 * que quiere recibir correos (consentimiento). POST /api/profile-subscription-bulk-create-jobs → 202.
 */
export function subscribeBody(email: string, listId: string, source: string): KlaviyoJson {
  return {
    data: {
      type: "profile-subscription-bulk-create-job",
      attributes: {
        custom_source: source,
        profiles: { data: [{ type: "profile", attributes: { email, subscriptions: { email: { marketing: { consent: "SUBSCRIBED" } } } } }] },
      },
      relationships: { list: { data: { type: "list", id: listId } } },
    },
  };
}

export async function subscribeToList(cfg: KlaviyoConfig, email: string, source: string): Promise<void> {
  if (!cfg.listId) throw new KlaviyoError("Falta KLAVIYO_LIST_ID.", 0);
  await klaviyoRequest(cfg, "/profile-subscription-bulk-create-jobs", { method: "POST", body: subscribeBody(email, cfg.listId, source) });
}

/* --------------------------------- Cuenta --------------------------------- */

export type KlaviyoAccount = { id: string; name: string | null; publicKey: string | null };

export function parseAccount(json: unknown): KlaviyoAccount | null {
  if (!json || typeof json !== "object" || !("data" in json) || !Array.isArray(json.data)) return null;
  const a: unknown = json.data[0];
  if (!a || typeof a !== "object" || !("id" in a) || typeof a.id !== "string") return null;
  const attrs = "attributes" in a && a.attributes && typeof a.attributes === "object" ? a.attributes : null;
  const contact = attrs && "contact_information" in attrs && attrs.contact_information && typeof attrs.contact_information === "object" ? attrs.contact_information : null;
  const name = contact && "organization_name" in contact && typeof contact.organization_name === "string" ? contact.organization_name : null;
  const publicKey = attrs && "public_api_key" in attrs && typeof attrs.public_api_key === "string" ? attrs.public_api_key : null;
  return { id: a.id, name, publicKey };
}

/** GET /api/accounts (scope accounts:read). */
export async function getAccount(cfg: KlaviyoConfig): Promise<KlaviyoAccount> {
  const account = parseAccount(await klaviyoRequest(cfg, "/accounts"));
  if (!account) throw new KlaviyoError("Respuesta inesperada de Klaviyo.", 200);
  return account;
}

/* ------------------------------- Pedidos ---------------------------------- */

export type KlaviyoOrderItem = {
  productId: string;
  sku: string | null;
  name: string;
  variantLabel: string | null;
  quantity: number;
  unitPriceClp: number;
  /** Rutas relativas o absolutas; se convierten a absolutas. */
  url: string | null;
  imageUrl: string | null;
  category: string | null;
};

export type KlaviyoOrder = {
  id: string;
  number: number;
  email: string;
  name: string;
  phone: string | null;
  totalClp: number;
  subtotalClp: number;
  discountClp: number;
  shippingClp: number;
  promoCode: string | null;
  address: { street: string | null; number: string | null; apartment: string | null; comuna: string | null; city: string | null; region: string | null; postalCode: string | null };
  tracking: string | null;
  paidAt: string | null;
  orderUrl: string;
  items: KlaviyoOrderItem[];
};

export type OrderEventKind = "started" | "placed" | "fulfilled" | "cancelled";

const METRIC: Record<OrderEventKind, string> = {
  started: "Started Checkout",
  placed: "Placed Order",
  fulfilled: "Fulfilled Order",
  cancelled: "Cancelled Order",
};

const absolute = (url: string | null, siteUrl: string): string | null => {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return url.startsWith("/") ? `${siteUrl}${url}` : null;
};

/** Mismo id que el catálogo y los pixeles: SKU o, si no hay, el id del producto. */
const productKey = (i: KlaviyoOrderItem) => (i.sku && i.sku.trim() ? i.sku.trim() : i.productId);

/** Eventos de Klaviyo para un cambio de estado del pedido. "Cancelled Order" solo si el pedido llegó a pagarse. */
export function buildOrderEvents(o: KlaviyoOrder, kind: OrderEventKind, siteUrl: string, now = new Date()): KlaviyoEvent[] {
  if (kind === "cancelled" && !o.paidAt) return [];
  const site = siteUrl.replace(/\/+$/, "");
  const categories = [...new Set(o.items.map((i) => i.category).filter((c): c is string => Boolean(c)))];
  const items: KlaviyoJson[] = o.items.map((i) => ({
    ProductID: productKey(i),
    SKU: i.sku,
    ProductName: i.name,
    Variant: i.variantLabel,
    Quantity: i.quantity,
    ItemPrice: i.unitPriceClp,
    RowTotal: i.unitPriceClp * i.quantity,
    ProductURL: absolute(i.url, site),
    ImageURL: absolute(i.imageUrl, site),
    Categories: i.category ? [i.category] : [],
    Brand: BRAND,
  }));
  const a = o.address;
  const street = [a.street, a.number].filter(Boolean).join(" ");
  const phone = normalizeChilePhone(o.phone);
  const profile: KlaviyoProfile = {
    email: o.email,
    ...splitName(o.name),
    ...(phone ? { phone_number: phone } : {}),
    location: { address1: street || undefined, address2: a.apartment ?? undefined, city: a.comuna ?? a.city ?? undefined, region: a.region ?? undefined, zip: a.postalCode ?? undefined, country: "Chile" },
  };
  const properties: { [key: string]: KlaviyoJson } = {
    OrderId: String(o.number),
    Categories: categories,
    ItemNames: o.items.map((i) => i.name),
    Items: items,
    ItemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    Subtotal: o.subtotalClp,
    ShippingCost: o.shippingClp,
    DiscountCode: o.promoCode,
    DiscountValue: o.discountClp,
    ShippingAddress: { Address1: street || null, Address2: a.apartment, City: a.comuna ?? a.city, Region: a.region, Zip: a.postalCode, Country: "Chile" },
    OrderURL: o.orderUrl,
  };
  const time = now.toISOString();
  const metric = METRIC[kind];

  if (kind === "started") {
    return [{ metric, profile, value: o.totalClp, uniqueId: `started-${o.id}`, time, properties: { ...properties, CheckoutURL: o.orderUrl } }];
  }
  if (kind === "fulfilled") {
    return [{ metric, profile, value: o.totalClp, uniqueId: `fulfilled-${o.id}`, time, properties: { ...properties, TrackingNumber: o.tracking } }];
  }
  if (kind === "cancelled") {
    return [{ metric, profile, value: o.totalClp, uniqueId: `cancelled-${o.id}`, time, properties }];
  }
  const placed: KlaviyoEvent = { metric, profile, value: o.totalClp, uniqueId: `placed-${o.id}`, time: o.paidAt ?? time, properties };
  const ordered: KlaviyoEvent[] = o.items.map((i, idx) => ({
    metric: "Ordered Product",
    profile,
    value: i.unitPriceClp * i.quantity,
    uniqueId: `ordered-${o.id}-${idx}`,
    time: o.paidAt ?? time,
    properties: {
      OrderId: String(o.number),
      ProductID: productKey(i),
      SKU: i.sku,
      ProductName: i.name,
      Variant: i.variantLabel,
      Quantity: i.quantity,
      ItemPrice: i.unitPriceClp,
      ProductURL: absolute(i.url, site),
      ImageURL: absolute(i.imageUrl, site),
      Categories: i.category ? [i.category] : [],
      ProductBrand: BRAND,
    },
  }));
  return [placed, ...ordered];
}
