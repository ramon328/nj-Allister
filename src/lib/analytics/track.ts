import { GA4_EVENT, TIKTOK_EVENT, klaviyoSiteId, toGa4Params, toKlaviyoCalls, toMetaCustomData, toTikTokProperties, type KlaviyoCall, type TrackEvent, type TrackPayload } from "./events";

/* track(event, payload): un evento de e-commerce hacia todos los pixeles configurados (Meta, TikTok, GA4) y Klaviyo.
   Si los pixeles aún no cargan (se cargan afterInteractive) el evento queda en cola y el script de
   inicio la vacía. Sin pixeles configurados es un no-op (la cola se acota). Nunca lanza. */

type Queued = { event: TrackEvent; payload: TrackPayload };
type Fn = (...args: unknown[]) => void;
type AnalyticsWindow = Window & {
  fbq?: Fn;
  ttq?: { track?: Fn; page?: Fn };
  gtag?: Fn;
  __alReady?: boolean;
  __alQueue?: Queued[];
  __alDispatch?: (q: Queued) => void;
  klaviyo?: { push?: (call: KlaviyoCall) => void };
  _klOnsite?: KlaviyoCall[];
};

const MAX_QUEUE = 30;

function dispatch({ event, payload }: Queued) {
  const w = window as AnalyticsWindow;
  try {
    if (typeof w.fbq === "function") {
      if (payload.eventId) w.fbq("track", event, toMetaCustomData(payload), { eventID: payload.eventId });
      else w.fbq("track", event, toMetaCustomData(payload));
    }
  } catch (e) {
    console.warn("[track] meta", e);
  }
  try {
    if (w.ttq && typeof w.ttq.track === "function") {
      if (payload.eventId) w.ttq.track(TIKTOK_EVENT[event], toTikTokProperties(payload), { event_id: payload.eventId });
      else w.ttq.track(TIKTOK_EVENT[event], toTikTokProperties(payload));
    }
  } catch (e) {
    console.warn("[track] tiktok", e);
  }
  try {
    if (typeof w.gtag === "function") w.gtag("event", GA4_EVENT[event], toGa4Params(payload));
  } catch (e) {
    console.warn("[track] ga4", e);
  }
}

const KLAVIYO_ENABLED = klaviyoSiteId(process.env.NEXT_PUBLIC_KLAVIYO_SITE_ID) !== null;

/** Klaviyo tiene su propia cola (`_klOnsite`), que klaviyo.js procesa al cargar: no depende de __alReady. */
function dispatchKlaviyo(event: TrackEvent, payload: TrackPayload) {
  if (!KLAVIYO_ENABLED) return;
  const w = window as AnalyticsWindow;
  try {
    for (const call of toKlaviyoCalls(event, payload, window.location.origin)) {
      if (w.klaviyo && typeof w.klaviyo.push === "function") w.klaviyo.push(call);
      else {
        const q = (w._klOnsite ??= []);
        if (q.length < MAX_QUEUE) q.push(call);
      }
    }
  } catch (e) {
    console.warn("[track] klaviyo", e);
  }
}

export function track(event: TrackEvent, payload: TrackPayload): void {
  if (typeof window === "undefined") return;
  const w = window as AnalyticsWindow;
  dispatchKlaviyo(event, payload);
  registerDispatcher();
  if (w.__alReady) {
    dispatch({ event, payload });
    return;
  }
  const q = (w.__alQueue ??= []);
  if (q.length < MAX_QUEUE) q.push({ event, payload });
}

/** PageView en navegación del lado del cliente (la carga inicial la envía el script de inicio). GA4 lo hace solo. */
export function trackPageView(): void {
  if (typeof window === "undefined") return;
  const w = window as AnalyticsWindow;
  if (!w.__alReady) return;
  try {
    if (typeof w.fbq === "function") w.fbq("track", "PageView");
    if (w.ttq && typeof w.ttq.page === "function") w.ttq.page();
  } catch {
    /* nunca romper la navegación */
  }
}

/** Deja `dispatch` disponible para el script de inicio y, si este ya corrió, vacía lo que haya quedado en cola. */
export function registerDispatcher(): void {
  if (typeof window === "undefined") return;
  const w = window as AnalyticsWindow;
  w.__alDispatch = dispatch;
  if (w.__alReady && w.__alQueue?.length) {
    const q = w.__alQueue;
    w.__alQueue = [];
    q.forEach(dispatch);
  }
}
