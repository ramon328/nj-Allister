import { graphRequest, MetaError, type MetaConfig } from "./graph";
import { IG_CAPTION_MAX, IG_CAROUSEL_MAX } from "./constants";

/*
 * Publicación en Instagram por pasos (Content Publishing API), para el calendario:
 *   1) crear contenedor(es)  2) esperar FINISHED  3) /media_publish.
 * Cada paso por separado: el motor guarda el contenedor entre pasos y así un reintento nunca publica dos veces.
 * Puro (config + token por parámetro): se prueba con fetch simulado.
 */

export type IgKind = "feed" | "carousel" | "reel" | "story";
export type IgItem = { url: string; type: "image" | "video" };
export type IgContainerStatus = "FINISHED" | "IN_PROGRESS" | "PUBLISHED" | "ERROR" | "EXPIRED" | "UNKNOWN";

/** Tope oficial de publicaciones por cuenta en 24 h (los carruseles cuentan como una). */
export const IG_PUBLISH_QUOTA = 100;

const create = (cfg: MetaConfig, token: string, igUserId: string, params: Record<string, string | boolean>) =>
  graphRequest<{ id?: string }>(cfg, token, `${igUserId}/media`, { method: "POST", params });

const idOf = (r: { id?: string }): string => {
  if (!r.id) throw new MetaError("bad_response", "Instagram no entregó el contenedor.");
  return r.id;
};

const httpsOnly = (items: IgItem[]) => {
  if (items.some((i) => !/^https:\/\//.test(i.url))) throw new MetaError("bad_response", "Los archivos deben tener una URL pública https.");
};

/**
 * Crea el contenedor a publicar (para carrusel: primero los hijos). Devuelve el id del contenedor final.
 * Feed = 1 foto · Carrusel = 2–10 fotos/videos · Reel = 1 video (REELS) · Historia = 1 foto o video (sin texto).
 */
export async function createIgContainer(cfg: MetaConfig, token: string, igUserId: string, input: { kind: IgKind; items: IgItem[]; caption: string }): Promise<{ containerId: string; children: string[] }> {
  const { kind, items } = input;
  httpsOnly(items);
  const caption = input.caption.slice(0, IG_CAPTION_MAX);
  const first = items[0];
  if (!first) throw new MetaError("bad_response", "El post no tiene fotos ni video.");
  if (kind === "feed") {
    if (items.length !== 1 || first.type !== "image") throw new MetaError("bad_response", "Un post de feed lleva una sola foto.");
    return { containerId: idOf(await create(cfg, token, igUserId, { image_url: first.url, caption })), children: [] };
  }
  if (kind === "reel") {
    if (items.length !== 1 || first.type !== "video") throw new MetaError("bad_response", "Un reel lleva un solo video.");
    return { containerId: idOf(await create(cfg, token, igUserId, { media_type: "REELS", video_url: first.url, caption, share_to_feed: true })), children: [] };
  }
  if (kind === "story") {
    if (items.length !== 1) throw new MetaError("bad_response", "Una historia lleva una sola foto o video.");
    const p: Record<string, string> = first.type === "video" ? { media_type: "STORIES", video_url: first.url } : { media_type: "STORIES", image_url: first.url };
    return { containerId: idOf(await create(cfg, token, igUserId, p)), children: [] };
  }
  if (items.length < 2 || items.length > IG_CAROUSEL_MAX) throw new MetaError("bad_response", `Un carrusel lleva entre 2 y ${IG_CAROUSEL_MAX} archivos.`);
  const children: string[] = [];
  for (const it of items) {
    const p: Record<string, string | boolean> = it.type === "video" ? { media_type: "VIDEO", video_url: it.url, is_carousel_item: true } : { image_url: it.url, is_carousel_item: true };
    children.push(idOf(await create(cfg, token, igUserId, p)));
  }
  return { containerId: idOf(await create(cfg, token, igUserId, { media_type: "CAROUSEL", children: children.join(","), caption })), children };
}

export async function igContainerStatus(cfg: MetaConfig, token: string, containerId: string): Promise<{ code: IgContainerStatus; detail: string | null }> {
  const s = await graphRequest<{ status_code?: string; status?: string }>(cfg, token, containerId, { params: { fields: "status_code,status" } });
  const known: IgContainerStatus[] = ["FINISHED", "IN_PROGRESS", "PUBLISHED", "ERROR", "EXPIRED"];
  const code = known.find((k) => k === s.status_code) ?? "UNKNOWN";
  return { code, detail: s.status ?? null };
}

type Sleep = (ms: number) => Promise<void>;
const defaultSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Espera a que el contenedor (y sus hijos) estén FINISHED. Los videos tardan: se consulta cada `everyMs`
 * hasta `budgetMs`. Devuelve el último estado (IN_PROGRESS si se acabó el tiempo: el motor sigue en la
 * próxima ejecución). ERROR/EXPIRED lanzan.
 */
export async function waitIgContainer(
  cfg: MetaConfig,
  token: string,
  containerId: string,
  opts: { budgetMs: number; everyMs?: number; sleep?: Sleep; now?: () => number },
): Promise<IgContainerStatus> {
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const every = opts.everyMs ?? 5000;
  const end = now() + opts.budgetMs;
  for (;;) {
    const s = await igContainerStatus(cfg, token, containerId);
    if (s.code === "ERROR") throw new MetaError("bad_response", `Instagram rechazó el archivo: ${s.detail ?? "error al procesar"}`);
    if (s.code === "EXPIRED") throw new MetaError("bad_response", "El contenedor de Instagram venció (más de 24 h sin publicar).");
    if (s.code !== "IN_PROGRESS") return s.code === "UNKNOWN" ? "FINISHED" : s.code;
    if (now() + every > end) return "IN_PROGRESS";
    await sleep(every);
  }
}

export async function igPublishContainer(cfg: MetaConfig, token: string, igUserId: string, containerId: string): Promise<string> {
  return idOf(await graphRequest<{ id?: string }>(cfg, token, `${igUserId}/media_publish`, { method: "POST", params: { creation_id: containerId } }));
}

export async function igPermalink(cfg: MetaConfig, token: string, mediaId: string): Promise<string | null> {
  const r = await graphRequest<{ permalink?: string }>(cfg, token, mediaId, { params: { fields: "permalink" } }).catch(() => ({ permalink: undefined }));
  return r.permalink && /^https:\/\//.test(r.permalink) ? r.permalink : null;
}

/** Publicaciones usadas en las últimas 24 h y el tope (GET /content_publishing_limit). */
export async function igPublishingQuota(cfg: MetaConfig, token: string, igUserId: string): Promise<{ used: number; total: number }> {
  const r = await graphRequest<{ data?: Array<{ quota_usage?: number; config?: { quota_total?: number } }> }>(cfg, token, `${igUserId}/content_publishing_limit`, { params: { fields: "config,quota_usage" } });
  const row = r.data?.[0];
  return { used: row?.quota_usage ?? 0, total: row?.config?.quota_total ?? IG_PUBLISH_QUOTA };
}

/**
 * Si un contenedor ya figura PUBLISHED pero se perdió el id del post (la ejecución murió justo después de
 * publicar), lo busca entre los últimos del perfil por hora y texto. null si no hay coincidencia clara.
 */
export async function findRecentIgMedia(cfg: MetaConfig, token: string, igUserId: string, since: Date, caption: string): Promise<{ id: string; permalink: string | null } | null> {
  const r = await graphRequest<{ data?: Array<{ id: string; permalink?: string; timestamp?: string; caption?: string }> }>(cfg, token, `${igUserId}/media`, { params: { fields: "id,permalink,timestamp,caption", limit: 10 } });
  const head = caption.trim().slice(0, 60);
  const hit = (r.data ?? []).find((m) => {
    const t = m.timestamp ? new Date(m.timestamp).getTime() : 0;
    return t >= since.getTime() - 120_000 && (m.caption ?? "").trim().startsWith(head);
  });
  return hit ? { id: hit.id, permalink: hit.permalink ?? null } : null;
}
