/** Forma (parcial) de los endpoints públicos de Shopify: /products.json y /collections.json. */
export type ShopifyImage = { id: number; src: string; position?: number; updated_at?: string; width?: number; height?: number };
export type ShopifyVariant = { id: number; title: string; sku: string | null; price: string; compare_at_price: string | null; available: boolean; option1?: string | null };
export type ShopifyProduct = {
  id: number;
  title: string;
  handle: string;
  body_html: string | null;
  updated_at: string;
  published_at?: string | null;
  product_type: string;
  tags: string[] | string;
  variants: ShopifyVariant[];
  images: ShopifyImage[];
  options?: { name: string; values?: string[] }[];
};
export type ShopifyCollection = {
  id: number;
  title: string;
  handle: string;
  description: string | null;
  updated_at: string;
  published_at?: string | null;
  image?: { id?: number; src: string } | null;
  products_count?: number;
};

export type SyncField = "description" | "price" | "compare" | "stock" | "variants" | "tags" | "images" | "active" | "title" | "intro" | "membership";

/** Instantánea guardada en products.shopify_sync / collections.shopify_sync. */
export type SyncSnapshot = {
  v: number;
  /** Hash del valor de Shopify (fuente) la última vez que se procesó cada campo. */
  src: Partial<Record<SyncField, string>>;
  /** Hash del valor que quedó en nuestra base después de procesar (lo escrito o lo que ya había). */
  db: Partial<Record<SyncField, string>>;
  /** Fotos re-hosteadas: id y src de Shopify → URL en Supabase. */
  images?: { id: number; src: string; url: string }[];
};

export type Decision = "unchanged" | "apply" | "same" | "conflict";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

export type SyncChange = {
  entity: "product" | "collection";
  action: "create" | "update" | "hide" | "membership";
  id: string | null;
  label: string;
  slug?: string;
  fields?: Record<string, { antes: JsonValue; despues: JsonValue }>;
  note?: string;
};

export type SyncConflict = {
  entity: "product" | "collection";
  id: string;
  label: string;
  field: SyncField;
  reason: "editado-en-panel" | "cambio-de-precio-grande" | "titulo-distinto" | "error";
  ours: JsonValue;
  theirs: JsonValue;
  /** Hash de la fuente en conflicto: "mantener lo nuestro" lo marca como visto. */
  src?: string;
  /** Resuelto desde el panel. */
  resolved?: "ours" | "shopify";
};

/** Fila de sync_runs para el panel (sin el respaldo). */
export type SyncRunView = {
  id: string;
  trigger: "manual" | "cron";
  status: "running" | "ok" | "partial" | "error" | "skipped";
  dry_run: boolean;
  started_at: string;
  finished_at: string | null;
  message: string | null;
  stats: Partial<SyncStats>;
  changes?: SyncChange[];
  conflicts?: SyncConflict[];
};

export type SyncStats = {
  productos_shopify: number;
  colecciones_shopify: number;
  creados: number;
  actualizados: number;
  sin_cambios: number;
  ocultados: number;
  conflictos: number;
  colecciones_creadas: number;
  colecciones_actualizadas: number;
  fotos_subidas: number;
  pendientes: number;
  peticiones: number;
};

export type SyncProgress =
  | { type: "phase"; message: string }
  | { type: "progress"; done: number; total: number; message: string }
  | { type: "done"; report: SyncReport }
  | { type: "error"; message: string };

export type SyncReport = {
  runId: string | null;
  status: "ok" | "partial" | "error" | "skipped";
  dryRun: boolean;
  message: string;
  stats: SyncStats;
  changes: SyncChange[];
  conflicts: SyncConflict[];
};
