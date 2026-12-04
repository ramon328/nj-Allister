/**
 * Reglas puras de la sincronización Shopify → Allister (sin I/O: las prueban los tests unitarios).
 *
 * Detección de cambios (fusión a 3 vías por campo):
 *   - src  = hash del valor en Shopify ahora; snapshot.src = el de la última sincronización.
 *   - ours = hash del valor en nuestra base ahora; snapshot.db = lo que quedó tras la última sincronización.
 *   Si Shopify no cambió → nada. Si cambió y lo nuestro sigue igual → se aplica. Si cambiaron ambos
 *   (el admin editó en el panel después de la última sincronización) → se conserva lo nuestro y se
 *   reporta como conflicto.
 * Filas sin instantánea (sincronizadas antes con los scripts manuales): se consideran editadas solo si
 * su updated_at es posterior a LEGACY_BASELINE_AT (la última sincronización manual).
 */
import { htmlToRichText, decodeEntities } from "@/features/catalog/rich-text";
import type { ProductRow } from "@/lib/supabase/database.types";
import type { Decision, JsonValue, ShopifyCollection, ShopifyImage, ShopifyProduct, SyncConflict, SyncField, SyncSnapshot } from "./types";

export const SNAPSHOT_VERSION = 1;
/** Sube al cambiar la conversión HTML → texto: fuerza re-procesar descripciones no editadas. */
export const DESCRIPTION_CONVERTER = "rt2";
/** Última sincronización hecha con los scripts manuales (2026-12-02, 16:49 UTC fotos -hd). */
export const LEGACY_BASELINE_AT = "2026-12-02T17:00:00Z";
/** La sección "Despacho" promete despacho gratis: se omite (decisión del dueño, informe del 2026-12-02). */
export const DROP_SECTIONS = [/^Despacho\b/i];
/** Cambios de precio mayores a esto no se aplican solos (se reportan para revisar). */
export const MAX_PRICE_JUMP = 0.4;
export const IMAGE_MAX = 2000;

/* ---------------------------------------------------------------- hash */

function stable(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}

/** cyrb53: hash rápido de 53 bits, suficiente para detectar cambios (no es criptográfico). */
export function hashValue(v: unknown): string {
  const str = stable(v);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/* ---------------------------------------------------------------- normalización */

/** Igual que lo que deja el formulario del panel (trim, CRLF → LF): guardar sin cambios no es "editar". */
export function normDescription(v: string | null | undefined): string {
  return (v ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
}
export const normTags = (tags: string[]) => [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].sort();
export const toInt = (s: string | null | undefined) => (s == null || s === "" ? null : Math.round(Number(s)));

export function parseSnapshot(v: unknown): SyncSnapshot | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Partial<SyncSnapshot>;
  if (typeof o.v !== "number" || !o.src || !o.db) return null;
  return { v: o.v, src: o.src, db: o.db, images: Array.isArray(o.images) ? o.images : undefined };
}

/* ---------------------------------------------------------------- decisión por campo */

export function decide(o: { field: SyncField; src: string; ours: string; desired: string; snap: SyncSnapshot | null; legacyEdited: boolean }): Decision {
  const prevSrc = o.snap?.src[o.field];
  if (prevSrc !== undefined && prevSrc === o.src) return "unchanged";
  if (o.desired === o.ours) return "same";
  const prevDb = o.snap?.db[o.field];
  const edited = prevDb !== undefined ? prevDb !== o.ours : o.legacyEdited;
  return edited ? "conflict" : "apply";
}

export const isLegacyEdited = (updatedAt: string | null | undefined) => Boolean(updatedAt && Date.parse(updatedAt) > Date.parse(LEGACY_BASELINE_AT));

/* ---------------------------------------------------------------- producto */

export type ProductLike = {
  id: string;
  sku: string;
  slug: string;
  name: string;
  description: string | null;
  price_clp: number;
  compare_price_clp: number | null;
  stock: number;
  variants: unknown;
  tags: string[];
  image_url: string | null;
  gallery_images: string[];
  active: boolean;
  updated_at: string;
  shopify_sync: unknown;
};

export type ProductVariantOut = { title: string; sku: string | null; available: boolean };

/** Lo que Shopify dice de un producto, ya en el formato de nuestra base. */
export function shopifyProductValues(sp: ShopifyProduct, collHandles: string[]) {
  const v0 = sp.variants[0];
  const price = toInt(v0?.price) ?? 0;
  const compareRaw = toInt(v0?.compare_at_price);
  const tags = typeof sp.tags === "string" ? sp.tags.split(",") : sp.tags;
  const realOptions = Boolean(sp.options?.[0]?.name && sp.options[0].name !== "Title");
  return {
    description: normDescription(htmlToRichText(sp.body_html, { dropSections: DROP_SECTIONS })) || null,
    price: { price, compare: compareRaw && compareRaw > price ? compareRaw : null },
    available: sp.variants.some((v) => v.available),
    variants: realOptions ? sp.variants.map((v): ProductVariantOut => ({ title: v.title, sku: v.sku || null, available: v.available })) : [],
    tags: normTags([...tags, ...collHandles]),
    images: sp.images.map((i) => i.src.split("?")[0]),
    title: sp.title.trim(),
  };
}

/** Hash de la FUENTE por campo (incluye la versión del conversor en la descripción). */
export function sourceHashes(sp: ShopifyProduct, collHandles: string[]): Record<Exclude<SyncField, "intro" | "membership" | "compare">, string> {
  const s = shopifyProductValues(sp, collHandles);
  return {
    description: hashValue([DESCRIPTION_CONVERTER, sp.body_html ?? ""]),
    price: hashValue(s.price),
    stock: hashValue(s.available),
    variants: hashValue(s.variants),
    tags: hashValue(s.tags),
    images: hashValue(s.images),
    active: hashValue(true),
    title: hashValue(s.title),
  };
}

export function ourHashes(p: ProductLike) {
  return {
    description: hashValue(normDescription(p.description)),
    price: hashValue({ price: p.price_clp, compare: p.compare_price_clp }),
    stock: hashValue(p.stock > 0),
    variants: hashValue(Array.isArray(p.variants) ? p.variants : []),
    tags: hashValue(normTags(p.tags)),
    images: hashValue([p.image_url, ...p.gallery_images].filter(Boolean)),
    active: hashValue(p.active),
  };
}

/** Foto de Shopify → URL ya alojada (null = hay que subirla a `path`). */
export type ImageResolution = { id: number; src: string; url: string | null; path: string };
export type ImageResolver = (img: ShopifyImage, sku: string) => ImageResolution;

export type ProductPatch = Partial<Pick<ProductRow, "description" | "price_clp" | "compare_price_clp" | "stock" | "variants" | "tags" | "active">>;

export type ProductPlan = {
  patch: ProductPatch;
  fields: Record<string, { antes: JsonValue; despues: JsonValue }>;
  conflicts: SyncConflict[];
  notices: SyncConflict[];
  snapshot: SyncSnapshot;
  /** Fotos finales en orden; las que tienen url null se suben antes de escribir. */
  images: ImageResolution[] | null;
};

const preview = (s: string | null) => (s && s.length > 240 ? `${s.slice(0, 240)}…` : s);

/**
 * Plan de un producto existente: qué campos se escriben, cuáles quedan en conflicto y la instantánea nueva.
 * No hace I/O: las fotos se resuelven con `resolveImage` (URL existente o ruta a subir).
 */
export function planProduct(sp: ShopifyProduct, p: ProductLike, collHandles: string[], resolveImage: ImageResolver): ProductPlan {
  const snapRaw = parseSnapshot(p.shopify_sync);
  const snap = snapRaw && snapRaw.v === SNAPSHOT_VERSION ? snapRaw : null;
  const legacyEdited = isLegacyEdited(p.updated_at);
  const want = shopifyProductValues(sp, collHandles);
  const src = sourceHashes(sp, collHandles);
  const ours = ourHashes(p);
  const next: SyncSnapshot = { v: SNAPSHOT_VERSION, src: { ...snap?.src }, db: { ...snap?.db }, images: snap?.images };
  const plan: ProductPlan = { patch: {}, fields: {}, conflicts: [], notices: [], snapshot: next, images: null };
  const label = `${p.name} (${p.sku})`;

  const run = (field: keyof typeof ours, desiredHash: string, apply: () => void, conflictValues: () => [JsonValue, JsonValue], opts: { onlyDown?: boolean } = {}) => {
    let d = decide({ field, src: src[field], ours: ours[field], desired: desiredHash, snap, legacyEdited });
    // Sin instantánea, disponibilidad/visibilidad solo se bajan (no se reactiva lo que el admin ocultó).
    if (!snap && opts.onlyDown && d === "apply" && desiredHash === hashValue(true)) d = "same";
    if (d === "unchanged") return;
    if (d === "conflict") {
      const [o, t] = conflictValues();
      plan.conflicts.push({ entity: "product", id: p.id, label, field, reason: "editado-en-panel", ours: o, theirs: t, src: src[field] });
      return;
    }
    if (d === "apply") apply();
    next.src[field] = src[field];
    next.db[field] = d === "apply" ? desiredHash : ours[field];
  };

  // Descripción
  run("description", hashValue(normDescription(want.description)), () => {
    plan.patch.description = want.description;
    plan.fields.description = { antes: preview(p.description), despues: preview(want.description) };
  }, () => [preview(p.description), preview(want.description)]);

  // Precio + precio tachado (juntos: la base exige compare > price)
  const priceHash = hashValue(want.price);
  const jump = Math.abs(want.price.price - p.price_clp) / Math.max(1, p.price_clp);
  if (jump > MAX_PRICE_JUMP && decide({ field: "price", src: src.price, ours: ours.price, desired: priceHash, snap, legacyEdited }) === "apply") {
    plan.conflicts.push({ entity: "product", id: p.id, label, field: "price", reason: "cambio-de-precio-grande", ours: { precio: p.price_clp, tachado: p.compare_price_clp }, theirs: { precio: want.price.price, tachado: want.price.compare }, src: src.price });
  } else {
    run("price", priceHash, () => {
      if (want.price.price !== p.price_clp) {
        plan.patch.price_clp = want.price.price;
        plan.fields.price_clp = { antes: p.price_clp, despues: want.price.price };
      }
      if (want.price.compare !== p.compare_price_clp) {
        plan.patch.compare_price_clp = want.price.compare;
        plan.fields.compare_price_clp = { antes: p.compare_price_clp, despues: want.price.compare };
      }
    }, () => [{ precio: p.price_clp, tachado: p.compare_price_clp }, { precio: want.price.price, tachado: want.price.compare }]);
  }

  // Disponibilidad: agotado en Shopify → stock 0; vuelve a estar disponible → 10 (solo si lo bajó la sincronización).
  run("stock", hashValue(want.available), () => {
    const stock = want.available ? 10 : 0;
    plan.patch.stock = stock;
    plan.fields.stock = { antes: p.stock, despues: stock };
  }, () => [p.stock, want.available ? "disponible" : "agotado"], { onlyDown: true });

  run("variants", hashValue(want.variants), () => {
    plan.patch.variants = want.variants;
    plan.fields.variants = { antes: (Array.isArray(p.variants) ? p.variants : []) as JsonValue, despues: want.variants as unknown as JsonValue };
  }, () => [(Array.isArray(p.variants) ? p.variants : []) as JsonValue, want.variants as unknown as JsonValue]);

  run("tags", hashValue(want.tags), () => {
    plan.patch.tags = want.tags;
    plan.fields.tags = { antes: p.tags, despues: want.tags };
  }, () => [p.tags, want.tags]);

  run("active", hashValue(true), () => {
    plan.patch.active = true;
    plan.fields.active = { antes: p.active, despues: true };
  }, () => [p.active, true], { onlyDown: true });

  // Fotos: se resuelven solo si el conjunto de Shopify cambió.
  const current = [p.image_url, ...p.gallery_images].filter((u): u is string => Boolean(u));
  if (snap?.src.images !== src.images) {
    const resolved = sp.images.slice(0, 40).map((img) => resolveImage(img, p.sku));
    const known = resolved.every((r) => r.url);
    const desiredHash = known ? hashValue(resolved.map((r) => r.url)) : `upload:${src.images}`;
    const d = decide({ field: "images", src: src.images, ours: ours.images, desired: desiredHash, snap, legacyEdited });
    if (d === "conflict") {
      plan.conflicts.push({ entity: "product", id: p.id, label, field: "images", reason: "editado-en-panel", ours: current, theirs: sp.images.map((i) => i.src), src: src.images });
    } else if (d !== "unchanged") {
      next.src.images = src.images;
      if (d === "apply" && resolved.length) {
        plan.images = resolved;
        plan.fields.images = { antes: current, despues: resolved.map((r) => r.url ?? `(nueva) ${r.path}`) };
      } else next.db.images = ours.images;
      next.images = resolved.filter((r) => r.url).map((r) => ({ id: r.id, src: r.src, url: r.url as string }));
    }
  }

  // Título: los nombres del sitio son cortos ("Oliver II Black"); un título nuevo en Shopify se avisa, no se pisa.
  const prevTitle = snap?.src.title;
  if (prevTitle !== undefined && prevTitle !== src.title) plan.notices.push({ entity: "product", id: p.id, label, field: "title", reason: "titulo-distinto", ours: p.name, theirs: want.title });
  next.src.title = src.title;
  return plan;
}

/** Producto que ya no está publicado en Shopify: se oculta (nunca se borra). */
export function planRemoval(p: ProductLike): { hide: boolean; conflict: SyncConflict | null; snapshot: SyncSnapshot } {
  const snapRaw = parseSnapshot(p.shopify_sync);
  const snap = snapRaw && snapRaw.v === SNAPSHOT_VERSION ? snapRaw : null;
  const src = hashValue(false);
  const ours = hashValue(p.active);
  const next: SyncSnapshot = { v: SNAPSHOT_VERSION, src: { ...snap?.src }, db: { ...snap?.db }, images: snap?.images };
  const d = decide({ field: "active", src, ours, desired: src, snap, legacyEdited: isLegacyEdited(p.updated_at) });
  if (d === "conflict") return { hide: false, conflict: { entity: "product", id: p.id, label: `${p.name} (${p.sku})`, field: "active", reason: "editado-en-panel", ours: p.active, theirs: "no publicado en Shopify", src }, snapshot: next };
  if (d !== "unchanged") {
    next.src.active = src;
    next.db.active = d === "apply" ? src : ours;
  }
  return { hide: d === "apply", conflict: null, snapshot: next };
}

/* ---------------------------------------------------------------- productos nuevos */

const KIND_BY_TYPE: Array<[RegExp, "sol" | "optico" | "lectura"]> = [[/lectura/i, "lectura"], [/[oó]ptic|pantalla|filtro/i, "optico"], [/sol/i, "sol"]];

export function guessKind(sp: ShopifyProduct, collHandles: string[]): "sol" | "optico" | "lectura" {
  if (collHandles.includes("lectura")) return "lectura";
  if (collHandles.includes("filtro-azul")) return "optico";
  for (const [re, k] of KIND_BY_TYPE) if (re.test(sp.product_type) || re.test(sp.title)) return k;
  return "sol";
}

/** "Anteojos de sol polarizados Oliver II Demi Green con protección UV y antirreflejo" → "Oliver II Demi Green". */
export function shortName(title: string): string {
  const t = title
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(anteojos?|lentes?|gafas)\s+(de\s+sol|[oó]pticos?|de\s+lectura(\s+magn[eé]ticos?)?|para\s+pantallas?|con\s+filtro\s+azul)\s*/i, "")
    .replace(/\s+(con|y)\s+(protecci[oó]n|antirreflejo|anti-?reflejo|filtro|lentes?|cristales?)\b.*$/i, "")
    .replace(/\b(polarizad[oa]s?|anti-?reflejo|uv\s?400|mod\.)(?=\s|$)/gi, " ")
    .replace(/\s*[-–|:]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return (t || title.trim()).slice(0, 160);
}

export const slugFromHandle = (h: string, max = 95) => h.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "").slice(0, max).replace(/-$/, "");
export const skuFrom = (sp: ShopifyProduct) => (sp.variants.find((v) => v.sku)?.sku || `SHOP-${sp.id}`).toUpperCase().replace(/[^A-Z0-9._-]/g, "-").replace(/^[^A-Z0-9]+/, "").slice(0, 40);

/* ---------------------------------------------------------------- fotos */

const baseName = (u: string) => (u.split("?")[0].split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "");
/** Clave para reconocer la misma foto entre Shopify y Supabase ("s-IMG_1-hd.webp" ↔ "IMG_1.jpg"). */
export const imageKey = (u: string) => baseName(u).replace(/^s-/, "").replace(/-hd$/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const safeFileName = (u: string) => baseName(u).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-{2,}/g, "-").slice(0, 90);

/* ---------------------------------------------------------------- colecciones */

export function collectionText(html: string | null | undefined): string | null {
  const t = decodeEntities((html ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  if (!t) return null;
  return (/[.!?]$/.test(t) ? t : `${t}.`).slice(0, 2000);
}

/** Primer párrafo (texto corto de la tarjeta de la colección). */
export function collectionCardText(html: string | null | undefined): string | null {
  const first = (html ?? "").match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? html ?? "";
  const t = collectionText(first);
  if (!t) return null;
  if (t.length <= 600) return t;
  const cut = t.slice(0, 597);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

export type CollectionLike = { id: string; slug: string; name: string; intro: string | null; updated_at: string; shopify_sync: unknown };

export type CollectionPlan = {
  introPatch: string | null | undefined;
  membership: boolean;
  conflicts: SyncConflict[];
  snapshot: SyncSnapshot;
};

/**
 * Colección existente: introducción y pertenencia/orden de productos (solo los vinculados a Shopify).
 * `members` = nuestras filas actuales (product_id + position) de productos con shopify_id;
 * `desired` = las que corresponden según Shopify, en su orden.
 */
export function planCollection(sc: ShopifyCollection, c: CollectionLike, members: { product_id: string; position: number | null }[], desired: string[], shopifyOrder: number[]): CollectionPlan {
  const snapRaw = parseSnapshot(c.shopify_sync);
  const snap = snapRaw && snapRaw.v === SNAPSHOT_VERSION ? snapRaw : null;
  const legacyEdited = isLegacyEdited(c.updated_at);
  const next: SyncSnapshot = { v: SNAPSHOT_VERSION, src: { ...snap?.src }, db: { ...snap?.db } };
  const plan: CollectionPlan = { introPatch: undefined, membership: false, conflicts: [], snapshot: next };

  const intro = collectionText(sc.description);
  const srcIntro = hashValue(sc.description ?? "");
  const oursIntro = hashValue(c.intro ?? null);
  const dIntro = decide({ field: "intro", src: srcIntro, ours: oursIntro, desired: hashValue(intro), snap, legacyEdited });
  if (dIntro === "conflict") plan.conflicts.push({ entity: "collection", id: c.id, label: c.name, field: "intro", reason: "editado-en-panel", ours: c.intro, theirs: intro, src: srcIntro });
  else if (dIntro !== "unchanged") {
    if (dIntro === "apply") plan.introPatch = intro;
    next.src.intro = srcIntro;
    next.db.intro = dIntro === "apply" ? hashValue(intro) : oursIntro;
  }

  const srcMembers = hashValue(shopifyOrder);
  const ourList = [...members].sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9) || a.product_id.localeCompare(b.product_id)).map((m) => `${m.product_id}:${m.position ?? ""}`);
  const desiredList = desired.map((id, i) => `${id}:${i}`);
  const oursMembers = hashValue([...ourList].sort());
  const desiredMembers = hashValue([...desiredList].sort());
  const dMem = decide({ field: "membership", src: srcMembers, ours: oursMembers, desired: desiredMembers, snap, legacyEdited });
  if (dMem === "conflict") plan.conflicts.push({ entity: "collection", id: c.id, label: c.name, field: "membership", reason: "editado-en-panel", ours: members.length, theirs: desired.length, src: srcMembers });
  else if (dMem !== "unchanged") {
    plan.membership = dMem === "apply";
    next.src.membership = srcMembers;
    next.db.membership = dMem === "apply" ? desiredMembers : oursMembers;
  }
  return plan;
}

/** Hash de la pertenencia tal como queda después de aplicar `desired` (para la instantánea). */
export const membershipHash = (desired: string[]) => hashValue(desired.map((id, i) => `${id}:${i}`).sort());
