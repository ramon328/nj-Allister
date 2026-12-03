import { z } from "zod";
import type { SocialMetrics, SocialSource } from "@/lib/supabase/database.types";

/* Contenido social: reglas puras compartidas por servidor, cliente y pruebas (sin dependencias de servidor). */

export const SOCIAL_BUCKET = "social";
/** Tope de un video (el bucket también lo exige). */
export const SOCIAL_MAX_BYTES = 80 * 1024 * 1024;
export const SOCIAL_MAX_IMAGES = 10;

export const SOURCE_LABEL: Record<SocialSource, string> = { instagram: "Instagram", facebook: "Facebook", meta_ad: "Anuncio Meta", tiktok: "TikTok", manual: "Manual" };

export const METRIC_KEYS = ["views", "plays", "reach", "likes", "comments", "shares", "saves", "ad_spend", "ad_purchases", "roas"] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];
export const METRIC_LABEL: Record<MetricKey, string> = {
  views: "Vistas",
  plays: "Reproducciones",
  reach: "Alcance",
  likes: "Me gusta",
  comments: "Comentarios",
  shares: "Compartidos",
  saves: "Guardados",
  ad_spend: "Inversión anuncio",
  ad_purchases: "Compras anuncio",
  roas: "ROAS",
};

/** Limpia métricas: solo claves conocidas con números finitos ≥ 0 (lo demás se descarta). */
export function cleanMetrics(raw: unknown): SocialMetrics {
  const out: SocialMetrics = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of METRIC_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    const n = typeof v === "string" && v.trim() !== "" ? Number(v.replace(/\./g, "").replace(",", ".")) : v;
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) out[k] = k === "roas" ? Math.round(n * 100) / 100 : Math.round(n);
  }
  return out;
}

/** El número que manda para "más visto": vistas, si no reproducciones, si no alcance, si no me gusta. */
export function headlineViews(m: SocialMetrics): number {
  return m.views ?? m.plays ?? m.reach ?? m.likes ?? 0;
}

/** Etiqueta de la cifra principal ("vistas" o "me gusta" si es lo único que hay). */
export function headlineLabel(m: SocialMetrics): string {
  if (m.views !== undefined || m.plays !== undefined) return "vistas";
  if (m.reach !== undefined) return "personas alcanzadas";
  return "me gusta";
}

/**
 * Cifras cortas en español de Chile: 1.200.000 → "1,2 M", 12.400 → "12,4 mil", 950 → "950".
 * Un decimal como máximo y sin ",0".
 */
export function formatCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  const one = (x: number) => (Math.round(x * 10) / 10).toLocaleString("es-CL", { maximumFractionDigits: 1 });
  if (n >= 999_950) return `${one(n / 1_000_000)} M`;
  if (n >= 1_000) return `${one(n / 1_000)} mil`;
  return String(Math.round(n));
}

/* ------------------------------ enlaces ------------------------------ */

const PERMALINK_HOSTS: Array<{ re: RegExp; source: SocialSource; label: string }> = [
  { re: /(^|\.)instagram\.com$/, source: "instagram", label: "Ver en Instagram" },
  { re: /(^|\.)tiktok\.com$/, source: "tiktok", label: "Ver en TikTok" },
  { re: /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, source: "facebook", label: "Ver en Facebook" },
];

/** Enlace público de la publicación: https y de Instagram, TikTok o Facebook. */
export function parsePermalink(url: string): { ok: true; url: string; source: SocialSource; label: string } | { ok: false } {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return { ok: false };
  }
  if (u.protocol !== "https:" || u.username || u.password) return { ok: false };
  const host = u.hostname.toLowerCase();
  const hit = PERMALINK_HOSTS.find((h) => h.re.test(host));
  if (!hit) return { ok: false };
  u.hash = "";
  // Sin parámetros de rastreo (?igsh=…, ?utm_…).
  u.search = "";
  return { ok: true, url: u.toString(), source: hit.source, label: hit.label };
}

export function permalinkLabel(url: string | null): string {
  if (!url) return "";
  const p = parsePermalink(url);
  return p.ok ? p.label : "Ver publicación";
}

export const permalinkSchema = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === "" || parsePermalink(v).ok, "Pega el enlace https de Instagram, TikTok o Facebook.");

/* --------------------------- "más famoso" --------------------------- */

export type FameInput = { id: string; metrics: SocialMetrics; productIds: string[] };
export type Fame = { global: boolean; productTop: string[] };

/**
 * El reel más visto de toda la tienda (global) y, por producto, cuál de sus reels es el más visto.
 * Solo cuenta lo que tiene alguna cifra (> 0). Empates: gana el primero (orden del panel).
 */
export function rankFame(posts: FameInput[]): Map<string, Fame> {
  const out = new Map<string, Fame>(posts.map((p) => [p.id, { global: false, productTop: [] }]));
  let best: { id: string; v: number } | null = null;
  const perProduct = new Map<string, { id: string; v: number }>();
  for (const p of posts) {
    const v = headlineViews(p.metrics);
    if (v <= 0) continue;
    if (!best || v > best.v) best = { id: p.id, v };
    for (const pid of p.productIds) {
      const cur = perProduct.get(pid);
      if (!cur || v > cur.v) perProduct.set(pid, { id: p.id, v });
    }
  }
  if (best) out.get(best.id)!.global = true;
  for (const [pid, { id }] of perProduct) out.get(id)!.productTop.push(pid);
  return out;
}

/** Texto del distintivo: el del admin; si no, automático según el ranking. */
export function badgeFor(p: { badge_text: string; metrics: SocialMetrics; media_type: string }, fame: Fame | undefined, productId?: string): string {
  if (p.badge_text.trim()) return p.badge_text.trim();
  const noun = p.media_type === "video" ? "reel" : "post";
  if (fame?.global) return `Este es el lente de nuestro ${noun} más famoso`;
  if (productId && fame?.productTop.includes(productId)) return `Visto en nuestro ${noun} más visto`;
  return `Visto en nuestro ${noun}`;
}

/** "· 1,2 M vistas" o "" si no hay cifras. */
export function viewsSuffix(m: SocialMetrics): string {
  const v = headlineViews(m);
  return v > 0 ? `${formatCompact(v)} ${headlineLabel(m)}` : "";
}

/* ---------------------- sugerencia de productos ---------------------- */

export type MatchProduct = { id: string; name: string; sku: string; model_code: string | null; color_label: string | null };
export type MatchHit = { id: string; score: number; why: string[] };

const STOP = new Set(["de", "la", "el", "los", "las", "y", "en", "con", "para", "por", "del", "un", "una", "lentes", "lente", "anteojos", "anteojo", "sol", "nuevo", "nueva", "nuestro", "nuestros", "allister", "eyewear", "the", "and"]);

export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const tokens = (s: string) => normalize(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOP.has(t));

/** Distancia de edición acotada (para typos: "aviador" ≈ "aviadr"). */
function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Productos que probablemente aparecen en el texto de un post o anuncio (caption, hashtags, título).
 * SKU o código de modelo exacto pesan más; luego el nombre completo, hashtags pegados (#AviadorNegro),
 * palabras del nombre (con tolerancia a typos) y el color. Devuelve los `n` mejores sobre el umbral.
 */
export function matchProducts(text: string, products: MatchProduct[], n = 3, threshold = 3): MatchHit[] {
  const norm = normalize(text);
  if (!norm.trim()) return [];
  const words = new Set(tokens(text));
  const compact = norm.replace(/[^a-z0-9]+/g, "");
  const hashtags = [...norm.matchAll(/#([a-z0-9_]+)/g)].map((m) => m[1].replace(/_/g, ""));
  const hits: MatchHit[] = [];
  for (const p of products) {
    let score = 0;
    const why: string[] = [];
    const sku = normalize(p.sku).replace(/[^a-z0-9]+/g, "");
    if (sku.length >= 3 && compact.includes(sku)) {
      score += 10;
      why.push("SKU");
    }
    const model = p.model_code ? normalize(p.model_code).replace(/[^a-z0-9]+/g, "") : "";
    if (model.length >= 3 && model !== sku && compact.includes(model)) {
      score += 8;
      why.push("código de modelo");
    }
    const name = normalize(p.name).replace(/[^a-z0-9]+/g, " ").trim();
    const nameCompact = name.replace(/ /g, "");
    if (name.length >= 4 && norm.replace(/[^a-z0-9]+/g, " ").includes(name)) {
      score += 6;
      why.push("nombre");
    } else if (nameCompact.length >= 5 && hashtags.some((h) => h === nameCompact || h.includes(nameCompact))) {
      score += 6;
      why.push("hashtag");
    } else {
      const nameTokens = tokens(p.name);
      let partial = 0;
      for (const t of nameTokens) {
        if (words.has(t)) partial += 1.5;
        else if (t.length >= 5 && [...words].some((w) => editDistance(w, t) <= 1)) partial += 1;
      }
      if (partial > 0) {
        score += partial;
        why.push("palabras del nombre");
      }
    }
    if (p.color_label) {
      const color = tokens(p.color_label);
      if (color.length && color.every((c) => words.has(c))) {
        score += 1.5;
        why.push("color");
      }
    }
    if (score >= threshold) hits.push({ id: p.id, score, why });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, n);
}

/* ------------------------------ archivos ------------------------------ */

export type UploadKind = "video" | "image" | "poster";

/** Extensión y tipo aceptados para subir a mano. */
export function uploadType(name: string, type: string): { kind: "video" | "image"; ext: string; mime: string } | null {
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(name)?.[1] ?? "").toLowerCase();
  if (ext === "mp4" || type === "video/mp4") return { kind: "video", ext: "mp4", mime: "video/mp4" };
  if (ext === "mov" || type === "video/quicktime") return { kind: "video", ext: "mov", mime: "video/quicktime" };
  if (ext === "webm" || type === "video/webm") return { kind: "video", ext: "webm", mime: "video/webm" };
  if (ext === "jpg" || ext === "jpeg" || type === "image/jpeg") return { kind: "image", ext: "jpg", mime: "image/jpeg" };
  if (ext === "png" || type === "image/png") return { kind: "image", ext: "png", mime: "image/png" };
  if (ext === "webp" || type === "image/webp") return { kind: "image", ext: "webp", mime: "image/webp" };
  return null;
}

/** URL pública de un archivo del bucket `social`. */
export function socialUrl(supabaseUrl: string, path: string | null | undefined): string | null {
  if (!path) return null;
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${SOCIAL_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/* ------------------------- datos públicos (UI) ------------------------- */

/** Producto mínimo para la mini-tarjeta del reel. */
export type ReelProduct = {
  id: string;
  slug: string;
  name: string;
  sku: string;
  color_label: string | null;
  price_clp: number;
  compare_price_clp: number | null;
  image_url: string | null;
  stock: number;
  /** Tiene opciones obligatorias o variantes: se elige en la ficha, no se agrega a ciegas. */
  needsChoice: boolean;
  /** Etiqueta de promoción vigente ("2x1"), si aplica. */
  promo: string | null;
};

export type Reel = {
  id: string;
  mediaType: "image" | "video" | "carousel";
  video: string | null;
  poster: string | null;
  images: string[];
  permalink: string | null;
  permalinkLabel: string;
  caption: string;
  badge: string;
  views: string;
  /** El reel más visto de la tienda (distintivo "El más visto"). */
  famous: boolean;
  products: ReelProduct[];
};
