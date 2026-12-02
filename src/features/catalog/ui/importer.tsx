"use client";

import { useMemo, useRef, useState, type DragEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { Badge, Banner, Btn } from "@/components/ui";
import { cn, formatCLP } from "@/lib/format";
import type { CollectionView } from "@/lib/supabase/database.types";
import { commitImport, discardImport, extractImport, prepareImportUploads } from "../import/actions";
import {
  ACCEPT,
  cleanSku,
  FIELD_LABEL,
  FIELDS,
  fileKey,
  fileKind,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_FILES,
  nameFromFile,
  norm,
  parseIntSafe,
  parseKind,
  parsePrice,
  SKU_RE,
  suggestSku,
  tableToRows,
  type AiRow,
  type CommitResult,
  type CommitRow,
  type DraftRow,
  type ExistingProduct,
  type Field,
  type ImportImage,
  type RowStatus,
  type SheetTable,
} from "../import/shared";
import s from "./importer.module.css";

type Phase = "upload" | "reading" | "preview" | "saving" | "done";
type Origin = `t${number}` | "ai" | "img";
type Row = DraftRow & { origin: Origin; photoHint: string };

const KIND_OPTS: Array<[string, string]> = [["", "—"], ["sol", "Sol"], ["optico", "Óptico"], ["lectura", "Lectura"]];
const BATCH = 5;

let seq = 0;
const nextKey = () => `r${++seq}`;

function toDraft(a: AiRow, source: string, origin: Origin, collections: CollectionView[]): Row {
  const notes: string[] = [];
  let sku = cleanSku(a.sku);
  if (!sku) {
    sku = suggestSku(a.name, a.color);
    notes.push("SKU generado");
  }
  const kind = parseKind(a.kind) || parseKind(`${a.name} ${a.description}`);
  const coll = a.collection ? collections.find((c) => norm(c.name) === norm(a.collection) || norm(c.slug) === norm(a.collection)) : undefined;
  if (a.collection && !coll) notes.push(`Colección "${a.collection}" no existe`);
  const price = parsePrice(a.price);
  const compare = parsePrice(a.compare);
  const stock = parseIntSafe(a.stock);
  if (a.price && price === null) notes.push(`Precio ilegible: "${a.price}"`);
  return {
    key: nextKey(),
    selected: true,
    active: false,
    photos: [],
    source,
    notes,
    origin,
    photoHint: a.photo ?? "",
    name: a.name.slice(0, 160),
    sku,
    color: a.color.slice(0, 60),
    kind,
    collection: coll?.id ?? "",
    price: price === null ? "" : String(price),
    compare: compare === null ? "" : String(compare),
    stock: stock === null ? (a.stock ? a.stock : "") : String(stock),
    description: a.description,
    options: a.options,
  };
}

/** Empareja fotos con filas (por SKU, columna "Foto" o nombre); las sueltas crean filas nuevas. */
function attachPhotos(rows: Row[], images: ImportImage[]): Row[] {
  const out = rows.map((r) => ({ ...r, photos: [] as string[] }));
  const loose = new Map<string, ImportImage[]>();
  for (const img of images) {
    const k = fileKey(img.name);
    const full = norm(img.name.replace(/\.[a-z0-9]+$/i, ""));
    const hit =
      out.find((r) => r.photoHint && (norm(r.photoHint.replace(/\.[a-z0-9]+$/i, "")) === full || fileKey(r.photoHint) === k)) ??
      out.find((r) => norm(r.sku) === k || norm(r.sku) === full) ??
      out.find((r) => norm(`${r.name} ${r.color}`) === k || norm(r.name) === k);
    if (hit) hit.photos.push(img.path);
    else loose.set(k, [...(loose.get(k) ?? []), img]);
  }
  for (const imgs of loose.values()) {
    const first = imgs[0]!;
    out.push({
      key: nextKey(),
      selected: true,
      active: false,
      photos: imgs.map((i) => i.path),
      source: first.name,
      notes: ["Creado desde foto: completa precio y stock"],
      origin: "img",
      photoHint: "",
      name: nameFromFile(first.name),
      sku: suggestSku(nameFromFile(first.name), ""),
      color: "",
      kind: "",
      collection: "",
      price: "",
      compare: "",
      stock: "",
      description: "",
      options: "",
    });
  }
  // Visible por defecto solo si tiene foto, precio y stock; el admin puede cambiarlo.
  return out.map((r) => ({ ...r, active: r.photos.length > 0 && (parsePrice(r.price) ?? 0) > 0 && (parseIntSafe(r.stock) ?? 0) > 0 }));
}

function statusOf(r: Row, existing: Map<string, ExistingProduct>, dupes: Set<string>): RowStatus {
  const errors: string[] = [];
  const sku = cleanSku(r.sku);
  if (!r.name.trim()) errors.push("Falta nombre");
  if (!SKU_RE.test(sku)) errors.push("SKU inválido");
  if (dupes.has(sku)) errors.push("SKU repetido en el archivo");
  const price = parsePrice(r.price);
  const compare = parsePrice(r.compare);
  const stock = parseIntSafe(r.stock);
  if (r.price.trim() && price === null) errors.push("Precio inválido");
  if (r.compare.trim() && compare === null) errors.push("Precio antes inválido");
  if (r.stock.trim() && stock === null) errors.push("Stock inválido");
  const ex = existing.get(sku);
  if (ex) {
    const nextPrice = price ?? ex.price_clp;
    const nextCompare = compare ?? ex.compare_price_clp;
    if (compare !== null && compare <= nextPrice) errors.push("Precio antes debe ser mayor al precio");
    if (errors.length) return { kind: "error", errors };
    const changes: Array<{ field: string; before: string; after: string }> = [];
    if (nextPrice !== ex.price_clp) changes.push({ field: "Precio", before: formatCLP(ex.price_clp), after: formatCLP(nextPrice) });
    const cmp = nextCompare && nextCompare > nextPrice ? nextCompare : null;
    if (cmp !== ex.compare_price_clp) changes.push({ field: "Antes", before: ex.compare_price_clp ? formatCLP(ex.compare_price_clp) : "—", after: cmp ? formatCLP(cmp) : "—" });
    if (stock !== null && stock !== ex.stock) changes.push({ field: "Stock", before: String(ex.stock), after: String(stock) });
    if (r.photos.length) changes.push({ field: "Fotos", before: ex.image_url ? "con foto" : "sin foto", after: `+${r.photos.length}` });
    return { kind: "update", existing: ex, changes };
  }
  if (!r.kind) errors.push("Falta tipo");
  if (price === null || price <= 0) errors.push("Falta precio");
  if (compare !== null && price !== null && compare <= price) errors.push("Precio antes debe ser mayor al precio");
  return errors.length ? { kind: "error", errors } : { kind: "new" };
}

function toCommit(r: Row, st: RowStatus): CommitRow {
  return {
    key: r.key,
    mode: st.kind === "update" ? "update" : "create",
    id: st.kind === "update" ? st.existing.id : undefined,
    sku: cleanSku(r.sku),
    name: r.name.trim(),
    color: r.color.trim(),
    kind: (r.kind || "sol") as CommitRow["kind"],
    collection: r.collection,
    price: parsePrice(r.price),
    compare: parsePrice(r.compare),
    stock: parseIntSafe(r.stock),
    description: r.description.trim().slice(0, 4000),
    options: r.options.slice(0, 2000),
    active: r.active,
    photos: r.photos.slice(0, 10),
  };
}

async function putFile(url: string, file: File): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "PUT", body: file, headers: { "Content-Type": file.type || "application/octet-stream", "x-upsert": "false" } });
    return res.ok;
  } catch {
    return false;
  }
}

export function ProductImporter({ existing, collections }: { existing: ExistingProduct[]; collections: CollectionView[] }) {
  const [phase, setPhase] = useState<Phase>("upload");
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0, label: "" });
  const [batch, setBatch] = useState<string | null>(null);
  const [tables, setTables] = useState<SheetTable[]>([]);
  const [images, setImages] = useState<ImportImage[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [results, setResults] = useState<CommitResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const bySku = useMemo(() => new Map(existing.map((p) => [p.sku.toUpperCase(), p])), [existing]);
  const thumbs = useMemo(() => new Map(images.map((i) => [i.path, i.url])), [images]);
  const dupes = useMemo(() => {
    const seen = new Set<string>();
    const d = new Set<string>();
    for (const r of rows) {
      const k = cleanSku(r.sku);
      if (seen.has(k)) d.add(k);
      seen.add(k);
    }
    return d;
  }, [rows]);
  const statuses = useMemo(() => new Map(rows.map((r) => [r.key, statusOf(r, bySku, dupes)])), [rows, bySku, dupes]);
  const selected = rows.filter((r) => r.selected);
  const ready = selected.filter((r) => statuses.get(r.key)?.kind !== "error");
  const counts = useMemo(() => {
    const c = { new: 0, update: 0, error: 0 };
    for (const st of statuses.values()) c[st.kind]++;
    return c;
  }, [statuses]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    setError(null);
    const next = [...files];
    const bad: string[] = [];
    for (const f of Array.from(list)) {
      if (/\.(heic|heif)$/i.test(f.name)) bad.push(`${f.name}: HEIC no se puede leer; expórtala como JPG (en iPhone: Ajustes › Cámara › Formatos › Más compatible).`);
      else if (/\.doc$/i.test(f.name)) bad.push(`${f.name}: Word antiguo (.doc) no se puede leer; guárdalo como .docx o PDF.`);
      else if (!fileKind(f.name)) bad.push(`${f.name}: formato no soportado.`);
      else if (f.size > IMPORT_MAX_BYTES) bad.push(`${f.name}: supera 20 MB.`);
      else if (!next.some((x) => x.name === f.name && x.size === f.size)) next.push(f);
    }
    if (next.length > IMPORT_MAX_FILES) bad.push(`Máximo ${IMPORT_MAX_FILES} archivos por importación.`);
    setFiles(next.slice(0, IMPORT_MAX_FILES));
    if (bad.length) setError(bad.join(" "));
  }

  function buildRows(ts: SheetTable[], ai: Array<AiRow & { source: string }>, imgs: ImportImage[]) {
    const base: Row[] = [
      ...ts.flatMap((t, i) => tableToRows(t).map((a) => toDraft(a, `${t.file}${t.sheet && !/\.csv$/i.test(t.file) ? ` · ${t.sheet}` : ""}`, `t${i}`, collections))),
      ...ai.map((a) => toDraft(a, a.source, "ai", collections)),
    ];
    return attachPhotos(base, imgs);
  }

  async function read() {
    if (!files.length) return;
    setError(null);
    setPhase("reading");
    setProgress({ done: 0, total: files.length + 1, label: "Subiendo archivos…" });
    const prep = await prepareImportUploads(files.map((f) => ({ name: f.name, size: f.size })));
    if (!prep.ok) {
      setError(prep.error);
      setPhase("upload");
      return;
    }
    setBatch(prep.batch);
    let done = 0;
    const okUploads: Array<{ name: string; path: string }> = [];
    const failed: string[] = [];
    await Promise.all(
      prep.uploads.map(async (u, i) => {
        const ok = await putFile(u.url, files[i]!);
        if (ok) okUploads.push({ name: u.name, path: u.path });
        else failed.push(u.name);
        setProgress({ done: ++done, total: files.length + 1, label: "Subiendo archivos…" });
      }),
    );
    if (!okUploads.length) {
      setError("No se pudo subir ningún archivo. Revisa tu conexión e intenta de nuevo.");
      setPhase("upload");
      return;
    }
    setProgress({ done, total: files.length + 1, label: "Leyendo productos (los documentos de texto pueden tardar hasta un minuto)…" });
    const res = await extractImport(prep.batch, okUploads);
    if (!res.ok) {
      setError(res.error);
      setPhase("upload");
      return;
    }
    setTables(res.tables);
    setImages(res.images);
    setWarnings([...failed.map((n) => `${n}: no se pudo subir.`), ...res.warnings]);
    const built = buildRows(res.tables, res.aiRows, res.images);
    setRows(built);
    setPhase("preview");
    if (!built.length) setError("No se encontraron productos en los archivos.");
  }

  function remap(ti: number, col: number, field: Field | "") {
    const ts = tables.map((t, i) => (i === ti ? { ...t, mapping: t.mapping.map((m, c) => (c === col ? field : m === field && field ? "" : m)) } : t));
    setTables(ts);
    const kept = rows.filter((r) => r.origin !== `t${ti}` && r.origin !== "img");
    const t = ts[ti]!;
    const regenerated = tableToRows(t).map((a) => toDraft(a, `${t.file}${t.sheet && !/\.csv$/i.test(t.file) ? ` · ${t.sheet}` : ""}`, `t${ti}`, collections));
    setRows(attachPhotos([...kept, ...regenerated], images));
  }

  const patch = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const bulk = (p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.selected ? { ...r, ...p } : r)));

  async function cancel() {
    if (batch) await discardImport(batch);
    setPhase("upload");
    setFiles([]);
    setRows([]);
    setTables([]);
    setImages([]);
    setWarnings([]);
    setBatch(null);
    setError(null);
  }

  async function approve() {
    if (!batch || !ready.length) return;
    setPhase("saving");
    setError(null);
    const out: CommitResult[] = [];
    const list = ready.map((r) => toCommit(r, statuses.get(r.key)!));
    setProgress({ done: 0, total: list.length, label: "Guardando productos…" });
    for (let i = 0; i < list.length; i += BATCH) {
      const chunk = list.slice(i, i + BATCH);
      const res = await commitImport(batch, chunk).catch(() => ({ ok: false as const, error: "Se perdió la conexión con el servidor." }));
      if (res.ok) out.push(...res.results);
      else out.push(...chunk.map((c) => ({ key: c.key, ok: false, name: c.name, mode: c.mode, message: res.error })));
      setProgress({ done: Math.min(list.length, i + BATCH), total: list.length, label: "Guardando productos…" });
    }
    await discardImport(batch).catch(() => undefined);
    setResults(out);
    setPhase("done");
  }

  /* ---------------- Render ---------------- */

  if (phase === "done") {
    const ok = results.filter((r) => r.ok);
    const bad = results.filter((r) => !r.ok);
    return (
      <div className="stack" data-testid="import-summary">
        <Banner tone={bad.length ? "warn" : "success"}>
          {ok.filter((r) => r.mode === "create").length} creados · {ok.filter((r) => r.mode === "update").length} actualizados{bad.length ? ` · ${bad.length} con error` : ""}.
        </Banner>
        <ul className={s.results}>
          {results.map((r) => (
            <li key={r.key}>
              <Badge tone={r.ok ? (r.mode === "create" ? "ok" : "info") : "bad"}>{r.ok ? (r.mode === "create" ? "Creado" : "Actualizado") : "Error"}</Badge>{" "}
              {r.ok && r.id ? <Link href={`/admin/productos/${r.id}`} className="link-underline">{r.name}</Link> : <span>{r.name}</span>}
              {r.message ? <small className={s.muted}> — {r.message}</small> : null}
            </li>
          ))}
        </ul>
        <div className={s.actions}>
          <Link href="/admin/productos" className="btn btn--dark"><span>Ver productos</span></Link>
          <Btn variant="light" icon={false} onClick={() => { setResults([]); void cancel(); }}>Importar otro archivo</Btn>
        </div>
      </div>
    );
  }

  if (phase === "upload" || phase === "reading") {
    const busy = phase === "reading";
    return (
      <div className="stack">
        <div
          className={cn(s.drop, over && s.dropOver)}
          onDragOver={(e: DragEvent) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e: DragEvent) => { e.preventDefault(); setOver(false); if (!busy) addFiles(e.dataTransfer.files); }}
        >
          <p className={s.dropTitle}>Arrastra aquí tus archivos o</p>
          <Btn variant="light" icon={false} type="button" onClick={() => inputRef.current?.click()} disabled={busy}>Elegir archivos</Btn>
          <input ref={inputRef} type="file" multiple accept={ACCEPT} hidden data-testid="import-input" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          <p className={s.muted}>
            Excel (.xlsx, .xls), CSV, PDF, Word (.docx), TXT y fotos JPG, PNG o WebP. Hasta {IMPORT_MAX_FILES} archivos de 20 MB.
            <br />
            Las planillas se leen directo; PDF, Word y TXT los ordena la IA (nunca inventa precios). Las fotos se asocian por nombre de archivo al SKU o al nombre del producto: <strong>el texto dentro de las fotos o de PDF escaneados no se lee</strong>.
          </p>
        </div>
        {files.length ? (
          <ul className={s.files}>
            {files.map((f) => (
              <li key={`${f.name}-${f.size}`}>
                <span>{f.name}</span> <small className={s.muted}>{(f.size / 1024 / 1024).toFixed(1)} MB</small>
                {!busy ? <button type="button" className={s.x} aria-label={`Quitar ${f.name}`} onClick={() => setFiles((fs) => fs.filter((x) => x !== f))}>×</button> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {error ? <Banner tone="error">{error}</Banner> : null}
        {busy ? <ProgressBar {...progress} /> : null}
        <div className={s.actions}>
          <Btn onClick={read} loading={busy} disabled={!files.length}>Leer productos</Btn>
          {files.length && !busy ? <Btn variant="ghost" icon={false} onClick={() => setFiles([])}>Limpiar</Btn> : null}
        </div>
      </div>
    );
  }

  const saving = phase === "saving";
  return (
    <div className="stack" data-testid="import-preview">
      <div className={s.summary}>
        <Badge tone="ok">{counts.new} nuevos</Badge>
        <Badge tone="info">{counts.update} actualizan stock/precio</Badge>
        <Badge tone="bad">{counts.error} con error</Badge>
        <span className={s.muted}>{selected.length} de {rows.length} seleccionados · {ready.length} listos para subir</span>
      </div>
      {warnings.length ? <Banner tone="warn">{warnings.map((w) => <span key={w} className={s.block}>{w}</span>)}</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}

      {tables.map((t, ti) => (
        <details key={`${t.file}-${t.sheet}`} className={s.mapping}>
          <summary>Columnas de {t.file}{t.sheet && !/\.csv$/i.test(t.file) ? ` · ${t.sheet}` : ""} ({t.rows.length} filas) — ajustar si algo quedó mal</summary>
          <div className={s.mapGrid}>
            {t.headers.map((h, col) => (
              <label key={col} className={s.mapItem}>
                <span>{h}</span>
                <select className="input input--sm input--select" value={t.mapping[col] ?? ""} onChange={(e) => remap(ti, col, e.target.value as Field | "")} disabled={saving}>
                  <option value="">Ignorar</option>
                  {FIELDS.map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
                </select>
              </label>
            ))}
          </div>
          <p className={s.muted}>Cambiar el mapeo vuelve a armar las filas de esta planilla (se pierden las ediciones hechas en ellas).</p>
        </details>
      ))}

      <div className={s.bulk}>
        <Btn size="sm" variant="light" icon={false} onClick={() => setRows((rs) => rs.map((r) => ({ ...r, selected: true })))} disabled={saving}>Todos</Btn>
        <Btn size="sm" variant="light" icon={false} onClick={() => setRows((rs) => rs.map((r) => ({ ...r, selected: false })))} disabled={saving}>Ninguno</Btn>
        <label className={s.bulkItem}>Tipo
          <select className="input input--sm input--select" value="" onChange={(e) => e.target.value && bulk({ kind: e.target.value })} disabled={saving} aria-label="Cambiar tipo de los seleccionados">
            <option value="">Cambiar…</option>
            {KIND_OPTS.slice(1).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className={s.bulkItem}>Colección
          <select className="input input--sm input--select" value="" onChange={(e) => e.target.value && bulk({ collection: e.target.value === "-" ? "" : e.target.value })} disabled={saving} aria-label="Cambiar colección de los seleccionados">
            <option value="">Cambiar…</option>
            <option value="-">Sin colección</option>
            {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <Btn size="sm" variant="light" icon={false} onClick={() => bulk({ active: true })} disabled={saving}>Mostrar</Btn>
        <Btn size="sm" variant="light" icon={false} onClick={() => bulk({ active: false })} disabled={saving}>Ocultar</Btn>
      </div>

      <div className="atable-wrap"><table className={cn("atable", s.table)}>
        <thead><tr>
          <th><span className="sr-only">Incluir</span></th><th><span className="sr-only">Foto</span></th><th>Estado</th><th>Producto</th><th>SKU</th><th>Tipo</th><th>Colección</th>
          <th className="num">Precio</th><th className="num">Antes</th><th className="num">Stock</th><th>Visible</th><th>Opciones</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => {
            const st = statuses.get(r.key)!;
            const isUpd = st.kind === "update";
            const thumb = r.photos[0] ? thumbs.get(r.photos[0]) : undefined;
            return (
              <tr key={r.key} className={cn(!r.selected && s.off)} data-testid="import-row">
                <td><input type="checkbox" checked={r.selected} onChange={(e) => patch(r.key, { selected: e.target.checked })} aria-label={`Incluir ${r.name}`} disabled={saving} /></td>
                <td className="atable__img">
                  {thumb ? <Image src={thumb} alt="" width={48} height={48} unoptimized /> : <span className="atable__ph" aria-hidden="true" />}
                  {r.photos.length > 1 ? <small className={s.muted}>+{r.photos.length - 1}</small> : null}
                </td>
                <td className={s.status}>
                  {st.kind === "new" ? <Badge tone="ok">Nuevo</Badge> : null}
                  {st.kind === "update" ? (
                    <>
                      <Badge tone="info">Actualiza stock/precio</Badge>
                      {st.changes.length ? st.changes.map((c) => <small key={c.field} className={s.block}>{c.field}: {c.before} → {c.after}</small>) : <small className={s.block}>Sin cambios</small>}
                    </>
                  ) : null}
                  {st.kind === "error" ? (
                    <>
                      <Badge tone="bad">Error</Badge>
                      {st.errors.map((e) => <small key={e} className={cn(s.block, s.err)}>{e}</small>)}
                    </>
                  ) : null}
                  {r.notes.map((n) => <small key={n} className={cn(s.block, s.muted)}>{n}</small>)}
                </td>
                <td>
                  <input className={cn("input input--sm", s.wide)} value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} aria-label="Nombre" disabled={saving || isUpd} />
                  <input className={cn("input input--sm", s.wide)} value={r.color} placeholder="Color" onChange={(e) => patch(r.key, { color: e.target.value })} aria-label="Color" disabled={saving || isUpd} />
                  <small className={s.muted}>{r.source}</small>
                </td>
                <td><input className={cn("input input--sm", s.mid)} value={r.sku} onChange={(e) => patch(r.key, { sku: e.target.value.toUpperCase() })} aria-label="SKU" disabled={saving} /></td>
                <td>
                  {isUpd ? <span className={s.muted}>—</span> : (
                    <select className="input input--sm input--select" value={r.kind} onChange={(e) => patch(r.key, { kind: e.target.value })} aria-label="Tipo" disabled={saving}>
                      {KIND_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  )}
                </td>
                <td>
                  {isUpd ? <span className={s.muted}>—</span> : (
                    <select className="input input--sm input--select" value={r.collection} onChange={(e) => patch(r.key, { collection: e.target.value })} aria-label="Colección" disabled={saving}>
                      <option value="">Sin colección</option>
                      {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  )}
                </td>
                <td className="num"><input className={cn("input input--sm", s.num)} inputMode="numeric" value={r.price} placeholder={isUpd ? "igual" : "falta"} onChange={(e) => patch(r.key, { price: e.target.value })} aria-label="Precio" disabled={saving} /></td>
                <td className="num"><input className={cn("input input--sm", s.num)} inputMode="numeric" value={r.compare} placeholder={isUpd ? "igual" : ""} onChange={(e) => patch(r.key, { compare: e.target.value })} aria-label="Precio antes" disabled={saving} /></td>
                <td className="num"><input className={cn("input input--sm", s.num)} inputMode="numeric" value={r.stock} placeholder={isUpd ? "igual" : "0"} onChange={(e) => patch(r.key, { stock: e.target.value })} aria-label="Stock" disabled={saving} /></td>
                <td>{isUpd ? <small className={s.muted}>{st.existing.active ? "Visible" : "Oculto"}</small> : <input type="checkbox" checked={r.active} onChange={(e) => patch(r.key, { active: e.target.checked })} aria-label="Visible en la tienda" disabled={saving} />}</td>
                <td>{isUpd ? <span className={s.muted}>—</span> : <input className={cn("input input--sm", s.wide)} value={r.options} placeholder="Aumento: +1.00, +1.50" onChange={(e) => patch(r.key, { options: e.target.value })} aria-label="Opciones" disabled={saving} />}</td>
              </tr>
            );
          })}
          {rows.length === 0 ? <tr><td colSpan={12} className="atable__empty">No hay filas.</td></tr> : null}
        </tbody>
      </table></div>

      {saving ? <ProgressBar {...progress} /> : null}
      <div className={s.actions}>
        <Btn onClick={approve} loading={saving} disabled={!ready.length}>Aprobar y subir {ready.length} {ready.length === 1 ? "producto" : "productos"}</Btn>
        <Btn variant="ghost" icon={false} onClick={() => void cancel()} disabled={saving}>Cancelar</Btn>
        {selected.length > ready.length ? <span className={s.muted}>{selected.length - ready.length} seleccionados con error no se subirán.</span> : null}
      </div>
    </div>
  );
}

function ProgressBar({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={s.progress} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
      <div className={s.bar}><span style={{ width: `${pct}%` }} /></div>
      <small className={s.muted}>{label} {done}/{total}</small>
    </div>
  );
}
