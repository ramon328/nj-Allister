import "server-only";
import * as XLSX from "xlsx";
import { extractText } from "unpdf";
import mammoth from "mammoth";
import { z } from "zod";
import { streamChat, DeepSeekError, deepseekConfigured, deepseekErrorMessage } from "@/lib/ai/deepseek";
import { guessMapping, headerScore, IMPORT_MAX_ROWS, optionsToText, type AiRow, type SheetTable } from "./shared";

/**
 * Extracción del importador. Planillas: se leen directo (sin IA) y el admin ajusta el mapeo de
 * columnas. PDF / Word / TXT: se saca el texto y DeepSeek lo convierte en filas. La IA no ve
 * imágenes: el texto dentro de fotos o de PDF escaneados no se lee.
 */

const cell = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());

export function parseSheet(buf: Buffer, file: string): SheetTable[] {
  const isCsv = /\.csv$/i.test(file);
  // CSV como texto UTF-8 (respeta tildes); BOM fuera. xlsx/xls como binario.
  const wb = isCsv ? XLSX.read(buf.toString("utf8").replace(/^﻿/, ""), { type: "string", raw: true }) : XLSX.read(buf, { type: "buffer", cellDates: true });
  const out: SheetTable[] = [];
  for (const sheet of wb.SheetNames.slice(0, 10)) {
    const ws = wb.Sheets[sheet];
    if (!ws) continue;
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "", blankrows: false }).map((r) => r.map(cell));
    const rows = grid.filter((r) => r.some(Boolean));
    if (rows.length < 2) continue;
    // Cabecera: entre las 10 primeras filas, la que más parece nombres de campo.
    let hi = 0;
    let best = -1;
    rows.slice(0, 10).forEach((r, i) => {
      const s = headerScore(r);
      if (s > best) {
        best = s;
        hi = i;
      }
    });
    const width = Math.min(40, Math.max(...rows.map((r) => r.length)));
    const headers = Array.from({ length: width }, (_, i) => rows[hi]?.[i] || `Columna ${i + 1}`);
    const body = rows.slice(hi + 1, hi + 1 + IMPORT_MAX_ROWS).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
    if (body.length) out.push({ file, sheet, headers, rows: body, mapping: guessMapping(headers) });
  }
  return out;
}

export async function pdfText(buf: Buffer): Promise<string> {
  const { text } = await extractText(new Uint8Array(buf), { mergePages: true });
  return text;
}

export async function docxText(buf: Buffer): Promise<string> {
  const { value } = await mammoth.extractRawText({ buffer: buf });
  return value;
}

/* ---------------- Texto libre → filas (DeepSeek) ---------------- */

const CHUNK = 12_000;
const MAX_CHUNKS = 5;

const SYSTEM = `Eres un extractor de datos para una óptica chilena (lentes de sol, ópticos y de lectura).
Recibes texto copiado de un documento (lista de precios, catálogo, factura, correo). Devuelve SOLO JSON:
{"rows":[{"name":string,"sku":string|null,"color":string|null,"kind":"sol"|"optico"|"lectura"|null,"collection":string|null,"price_clp":number|null,"compare_price_clp":number|null,"stock":number|null,"description":string|null,"options":[{"name":string,"values":[string]}]}]}
Reglas:
- Una fila por producto (o por color si cada color tiene su propio SKU o precio).
- NUNCA inventes datos: si el precio, stock, SKU u otro dato no aparece explícito en el texto, usa null. No calcules precios.
- Precios en pesos chilenos enteros ("$29.990" → 29990). compare_price_clp solo si hay un precio "antes/normal" tachado mayor al precio.
- kind solo si el texto lo dice o es inequívoco (p. ej. "lentes de sol", "lectura +1.50", "marco óptico"); si no, null.
- options: valores que el cliente elige, p. ej. {"name":"Aumento","values":["+1.00","+1.50"]}. Si no hay, [].
- Ignora encabezados, totales, datos de contacto y texto que no sea un producto.`;

const aiRowSchema = z.object({
  name: z.string().nullish(),
  sku: z.string().nullish(),
  color: z.string().nullish(),
  kind: z.string().nullish(),
  collection: z.string().nullish(),
  price_clp: z.union([z.number(), z.string()]).nullish(),
  compare_price_clp: z.union([z.number(), z.string()]).nullish(),
  stock: z.union([z.number(), z.string()]).nullish(),
  description: z.string().nullish(),
  options: z.array(z.object({ name: z.string().nullish(), values: z.array(z.union([z.string(), z.number()])).nullish() })).nullish(),
});
const aiOutSchema = z.object({ rows: z.array(z.unknown()).max(400) });

const s = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v).trim());

function parseAiJson(text: string): AiRow[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const out = aiOutSchema.safeParse(data);
  if (!out.success) return [];
  const rows: AiRow[] = [];
  for (const raw of out.data.rows) {
    const r = aiRowSchema.safeParse(raw);
    if (!r.success || !s(r.data.name)) continue;
    const d = r.data;
    rows.push({
      name: s(d.name).slice(0, 160),
      sku: s(d.sku),
      color: s(d.color),
      kind: s(d.kind),
      collection: s(d.collection),
      price: s(d.price_clp),
      compare: s(d.compare_price_clp),
      stock: s(d.stock),
      description: s(d.description).slice(0, 4000),
      options: optionsToText((d.options ?? []).map((o) => ({ name: s(o.name), values: (o.values ?? []).map((v) => s(v)).filter(Boolean) }))),
    });
  }
  return rows;
}

async function chunkToRows(text: string): Promise<AiRow[]> {
  let content = "";
  for await (const ev of streamChat({
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `Texto del documento:\n"""\n${text}\n"""` },
    ],
    temperature: 0,
    maxTokens: 8000,
  })) {
    if (ev.type === "done") content = ev.content;
  }
  return parseAiJson(content);
}

/** Convierte texto libre en filas. Devuelve también avisos (texto truncado, IA no configurada…). */
export async function textToRows(text: string, source: string): Promise<{ rows: AiRow[]; warnings: string[] }> {
  const clean = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length < 3) return { rows: [], warnings: [`${source}: no tiene texto legible (¿PDF escaneado o solo imágenes?). El texto dentro de imágenes no se lee.`] };
  if (!deepseekConfigured()) return { rows: [], warnings: [`${source}: falta DEEPSEEK_API_KEY, no se puede leer texto libre. Usa una planilla (Excel o CSV).`] };
  const warnings: string[] = [];
  const chunks: string[] = [];
  // Cortes en saltos de línea para no partir un producto por la mitad.
  let rest = clean;
  while (rest && chunks.length < MAX_CHUNKS) {
    if (rest.length <= CHUNK) {
      chunks.push(rest);
      rest = "";
      break;
    }
    const cut = rest.lastIndexOf("\n", CHUNK);
    const at = cut > CHUNK / 2 ? cut : CHUNK;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest) warnings.push(`${source}: el documento es muy largo; solo se leyeron los primeros ${(CHUNK * MAX_CHUNKS).toLocaleString("es-CL")} caracteres.`);
  try {
    const parts = await Promise.all(chunks.map(chunkToRows));
    const rows = parts.flat();
    if (!rows.length) warnings.push(`${source}: no se encontraron productos en el texto.`);
    return { rows, warnings };
  } catch (e) {
    if (!(e instanceof DeepSeekError)) console.error("[importar] deepseek", e);
    return { rows: [], warnings: [`${source}: ${deepseekErrorMessage(e)}`] };
  }
}
