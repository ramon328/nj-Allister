/* Atribución: de dónde llegó el visitante (UTM / referente, primer toque) y con qué clic de anuncio
   (fbclid / ttclid / gclid, último toque). Se guarda en cookies propias en el proxy y se copia al
   pedido al hacer checkout. Puro y sin dependencias de Node: corre en el proxy. */

export const FIRST_TOUCH_COOKIE = "al_ft";
export const CLICK_COOKIE = "al_clk";
export const ATTRIBUTION_MAX_AGE = 60 * 60 * 24 * 90; // 90 días

export type FirstTouch = {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  referrer?: string;
  landing_path?: string;
  /** ms Unix */
  ts: number;
};
export type ClickIds = { fbclid?: string; ttclid?: string; gclid?: string; ts: number };

/** La vuelta desde la pasarela de pago no es un origen de tráfico. */
const PAYMENT_HOSTS = /(^|\.)(flow\.cl|webpay\.cl|transbank\.cl|mercadopago\.c(l|om)|mercadolibre\.c(l|om)|khipu\.com)$/i;

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
const clean = (v: string | null, max = 200) => {
  const s = (v ?? "").trim().replace(/[\u0000-\u001F\u007F]/g, "");
  return s ? s.slice(0, max) : undefined;
};

/** Host del referente si es externo (instagram.com, l.facebook.com, google.com…); el propio sitio no cuenta. */
export function externalReferrer(referer: string | null, ownHost: string): string | undefined {
  if (!referer) return undefined;
  try {
    const host = new URL(referer).hostname.replace(/^www\./, "");
    if (!host || host === ownHost.replace(/^www\./, "") || PAYMENT_HOSTS.test(host)) return undefined;
    return host.slice(0, 200);
  } catch {
    return undefined;
  }
}

/** Primer toque a partir de la URL de llegada: solo si trae UTM o viene de otro sitio. */
export function firstTouchFrom(url: URL, referer: string | null, now = Date.now()): FirstTouch | null {
  const out: FirstTouch = { ts: now };
  let any = false;
  for (const k of UTM_KEYS) {
    const v = clean(url.searchParams.get(k));
    if (v) {
      out[k] = v;
      any = true;
    }
  }
  const ref = externalReferrer(referer, url.hostname);
  if (ref) {
    out.referrer = ref;
    any = true;
  }
  if (!any) return null;
  out.landing_path = url.pathname.slice(0, 300);
  return out;
}

export function clickIdsFrom(url: URL, now = Date.now()): ClickIds | null {
  const fbclid = clean(url.searchParams.get("fbclid"), 400);
  const ttclid = clean(url.searchParams.get("ttclid"), 400);
  const gclid = clean(url.searchParams.get("gclid"), 400);
  if (!fbclid && !ttclid && !gclid) return null;
  return { ...(fbclid ? { fbclid } : {}), ...(ttclid ? { ttclid } : {}), ...(gclid ? { gclid } : {}), ts: now };
}

export const encodeCookie = (v: object) => encodeURIComponent(JSON.stringify(v));

export function decodeCookie<T extends { ts: number }>(raw: string | undefined): T | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(decodeURIComponent(raw));
    if (!v || typeof v !== "object" || Array.isArray(v) || typeof (v as { ts?: unknown }).ts !== "number") return null;
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) if (typeof val === "string" || typeof val === "number") out[k] = typeof val === "string" ? val.slice(0, 500) : val;
    return out as T;
  } catch {
    return null;
  }
}

/** _fbc de Meta: si el pixel no lo creó (bloqueado o sin pixel), se arma desde el fbclid guardado. */
export function fbcFrom(fbcCookie: string | undefined, click: ClickIds | null): string | null {
  if (fbcCookie && /^fb\.\d\.\d+\..+$/.test(fbcCookie)) return fbcCookie.slice(0, 500);
  return click?.fbclid ? `fb.1.${click.ts}.${click.fbclid}` : null;
}

type CookieJar = { get(name: string): { value: string } | undefined };
type CookieSetter = { set(name: string, value: string, options: { httpOnly: boolean; secure: boolean; sameSite: "lax"; path: string; maxAge: number }): unknown };

/** Proxy: guarda primer toque (si no existe) y último clic (si llega uno nuevo). No lanza. */
export function persistAttribution(url: URL, referer: string | null, jar: CookieJar, out: { cookies: CookieSetter }) {
  try {
    const opts = { httpOnly: true, secure: url.protocol === "https:", sameSite: "lax" as const, path: "/", maxAge: ATTRIBUTION_MAX_AGE };
    if (!jar.get(FIRST_TOUCH_COOKIE)) {
      const ft = firstTouchFrom(url, referer);
      if (ft) out.cookies.set(FIRST_TOUCH_COOKIE, encodeCookie(ft), opts);
    }
    const clk = clickIdsFrom(url);
    if (clk) out.cookies.set(CLICK_COOKIE, encodeCookie(clk), opts);
  } catch {
    /* la atribución nunca debe romper una visita */
  }
}
