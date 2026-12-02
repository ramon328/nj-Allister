import type { ProductKind } from "@/lib/supabase/database.types";

/**
 * Importador de productos (/admin/productos/importar): tipos y utilidades puras compartidas entre
 * el servidor (extracción) y el cliente (vista previa editable). Sin dependencias de servidor.
 */

export const IMPORT_MAX_FILES = 20;
export const IMPORT_MAX_BYTES = 20 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 500;

export const DOC_EXT = ["xlsx", "xls", "csv", "pdf", "docx", "txt"] as const;
export const IMAGE_EXT = ["jpg", "jpeg", "png", "webp"] as const;
export const ACCEPT = [...DOC_EXT, ...IMAGE_EXT].map((e) => `.${e}`).join(",");

export type FileKind = "sheet" | "pdf" | "docx" | "txt" | "image";

export function fileKind(name: string): FileKind | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "xlsx" || ext === "xls" || ext === "csv") return "sheet";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "txt") return "txt";
  if ((IMAGE_EXT as readonly string[]).includes(ext)) return "image";
  return null;
}

/** Campos que se pueden mapear desde una columna de planilla. */
export const FIELDS = ["name", "sku", "color", "kind", "collection", "price", "compare", "stock", "description", "options", "photo"] as const;
export type Field = (typeof FIELDS)[number];
export const FIELD_LABEL: Record<Field, string> = {
  name: "Nombre",
  sku: "SKU",
  color: "Color",
  kind: "Tipo",
  collection: "Colección",
  price: "Precio",
  compare: "Precio antes",
  stock: "Stock",
  description: "Descripción",
  options: "Opciones",
  photo: "Foto (archivo)",
};

/** Mapeo columna → campo ("" = ignorar). */
export type Mapping = Array<Field | "">;

export type SheetTable = { file: string; sheet: string; headers: string[]; rows: string[][]; mapping: Mapping };

export type ImportImage = { path: string; name: string; url: string };

/** Fila estructurada por la IA desde texto libre (PDF, Word, TXT). Lo ausente viene vacío. */
export type AiRow = {
  name: string;
  sku: string;
  color: string;
  kind: string;
  collection: string;
  price: string;
  compare: string;
  stock: string;
  description: string;
  options: string;
  /** Nombre de archivo de foto indicado en la planilla (columna "Foto"). */
  photo?: string;
};

export type ExtractResult =
  | { ok: true; tables: SheetTable[]; aiRows: Array<AiRow & { source: string }>; images: ImportImage[]; warnings: string[] }
  | { ok: false; error: string };

/** Fila editable de la vista previa. Todo es texto para poder editar libremente. */
export type DraftRow = AiRow & {
  key: string;
  selected: boolean;
  active: boolean;
  photos: string[];
  source: string;
  notes: string[];
};

export type ExistingProduct = { id: string; sku: string; name: string; slug: string; price_clp: number; compare_price_clp: number | null; stock: number; active: boolean; image_url: string | null };

/* ---------------- Normalización ---------------- */

export const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** "$29.990", "29,990", "29990.00", 29990 → 29990. Vacío o ilegible → null (nunca se inventa). */
export function parsePrice(raw: string): number | null {
  const s = raw.replace(/clp|\$|\s/gi, "");
  if (!s) return null;
  let n: number;
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) n = Number(s.replace(/[.,]/g, ""));
  else if (/^\d+([.,]\d{1,2})?$/.test(s)) n = Math.round(Number(s.replace(",", ".")));
  else return null;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseIntSafe(raw: string): number | null {
  const s = raw.replace(/\s|unid(ades)?\.?|u\.?$/gi, "");
  if (!/^\d+([.,]0+)?$/.test(s)) return null;
  return Math.round(Number(s.replace(",", ".")));
}

export function parseKind(raw: string): ProductKind | "" {
  const s = norm(raw);
  if (!s) return "";
  if (/lectura|reading|aumento/.test(s)) return "lectura";
  if (/optic|receta|marco|armazon|frame|oftalm/.test(s)) return "optico";
  if (/\bsol\b|solar|sun|polariz/.test(s)) return "sol";
  return "";
}

/** "Aumento: +1.00, +1.50; Color lente: Gris" ↔ [{ name, values }]. */
export function parseOptions(raw: string): Array<{ name: string; required: boolean; values: Array<{ label: string }> }> {
  return raw
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const i = part.indexOf(":");
      const name = (i > 0 ? part.slice(0, i) : "Aumento").trim().slice(0, 40);
      const values = [...new Set((i > 0 ? part.slice(i + 1) : part).split(/[,|/]/).map((v) => v.trim().slice(0, 40)).filter(Boolean))].slice(0, 30);
      return { name, required: true, values: values.map((label) => ({ label })) };
    })
    .filter((o) => o.values.length > 0)
    .slice(0, 3);
}

export const optionsToText = (opts: Array<{ name: string; values: string[] }>) => opts.filter((o) => o.name && o.values.length).map((o) => `${o.name}: ${o.values.join(", ")}`).join("; ");

/* ---------------- Mapeo heurístico de columnas ---------------- */

const SYNONYMS: Array<[Field, RegExp]> = [
  // "precio antes" debe ganarle a "precio".
  ["compare", /(precio )?(antes|normal|lista|original|anterior|tachado|referencia)|compare|regular|precio sin desc/],
  ["price", /precio|price|valor|pvp|venta|monto|clp/],
  ["sku", /^(sku|cod|codigo|code|ref|referencia|item|id producto|art|articulo)( .*)?$/],
  ["stock", /stock|cantidad|qty|unidades|inventario|existencia|disponible/],
  ["name", /nombre|producto|modelo|^name|title|titulo|descripcion corta/],
  ["color", /colou?r|tono|montura/],
  ["kind", /^(tipo|categoria|kind|type|clase)( .*)?$/],
  ["collection", /colecci|collection|linea|familia|marca/],
  ["options", /opcion|aumento|graduaci|dioptr|variante|option/],
  ["photo", /foto|imagen|image|photo|archivo|img/],
  ["description", /descrip|detalle|description|nota|caracter/],
];

export function guessMapping(headers: string[]): Mapping {
  const used = new Set<Field>();
  const out: Mapping = headers.map((h) => {
    const n = norm(h);
    if (!n) return "";
    for (const [field, re] of SYNONYMS) {
      if (!used.has(field) && re.test(n)) {
        used.add(field);
        return field;
      }
    }
    return "";
  });
  // Sin columna de nombre: la descripción hace de nombre.
  if (!out.includes("name") && out.includes("description")) out[out.indexOf("description")] = "name";
  return out;
}

/** Puntaje de una fila como cabecera: cuántas celdas parecen nombres de campo. */
export const headerScore = (row: string[]) => guessMapping(row).filter(Boolean).length;

export function tableToRows(t: SheetTable): AiRow[] {
  const get = (r: string[], f: Field) => {
    const i = t.mapping.indexOf(f);
    return i >= 0 ? (r[i] ?? "").trim() : "";
  };
  return t.rows
    .map((r) => ({
      name: get(r, "name"),
      sku: get(r, "sku"),
      color: get(r, "color"),
      kind: get(r, "kind"),
      collection: get(r, "collection"),
      price: get(r, "price"),
      compare: get(r, "compare"),
      stock: get(r, "stock"),
      description: get(r, "description"),
      options: get(r, "options"),
      photo: get(r, "photo"),
    }))
    .filter((r) => r.name || r.sku);
}

/* ---------------- SKU / slug ---------------- */

export const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{0,39}$/;
export const cleanSku = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "-").replace(/[^A-Z0-9._-]/g, "").slice(0, 40);

/** SKU sugerido desde el nombre cuando la fuente no trae uno (se marca en la fila). */
export function suggestSku(name: string, color: string): string {
  const base = [...new Set(norm(`${name} ${color}`).toUpperCase().split(" ").filter(Boolean).map((w) => w.slice(0, 4)))].join("-").slice(0, 28);
  return `${base || "PROD"}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
}

/** Nombre legible desde un archivo: "luxe-ryder_negro.jpg" → "Luxe Ryder Negro". */
export const nameFromFile = (file: string) =>
  file
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+\d{1,2}$/, "")
    .trim()
    .replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/** Base para emparejar una foto con una fila: "QA-IMP-1_2.jpg" → "qa imp 1". */
export const fileKey = (file: string) => norm(file.replace(/\.[a-z0-9]+$/i, "").replace(/[-_ ]\d{1,2}$/, ""));

/* ---------------- Estado de la fila ---------------- */

export type RowStatus =
  | { kind: "new" }
  | { kind: "update"; existing: ExistingProduct; changes: Array<{ field: string; before: string; after: string }> }
  | { kind: "error"; errors: string[] };

export type CommitRow = {
  key: string;
  mode: "create" | "update";
  id?: string;
  sku: string;
  name: string;
  color: string;
  kind: ProductKind;
  collection: string;
  price: number | null;
  compare: number | null;
  stock: number | null;
  description: string;
  options: string;
  active: boolean;
  photos: string[];
};

export type CommitResult = { key: string; ok: boolean; id?: string; name: string; mode: "create" | "update"; message?: string };
