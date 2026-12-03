"use client";
import { createContext, useContext, useId, useRef, useState, useTransition, type MouseEvent } from "react";
import { cn } from "@/lib/format";
import { listSiteImages, uploadSiteImage } from "../actions";
import type { FieldDesc, Option } from "./descriptors";
import { HrefPicker } from "./link-picker";

/* Editor genérico: pinta un FieldDesc[] sobre un objeto JSON y devuelve el objeto nuevo.
   Errores por ruta ("ctas.0.href") como los devuelve issuesByPath() del servidor. */

export type Errors = Record<string, string>;

/** Avisa qué bloque de una lista se abrió (ruta de la lista + posición), para mostrarlo en la vista previa. */
export const BlockOpenContext = createContext<((path: string, index: number) => void) | null>(null);
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const join = (...parts: string[]) => parts.filter(Boolean).join(".");

/** key "" = el valor mismo (p. ej. cada foto de una lista de fotos). */
const getKey = (o: unknown, key: string): unknown => (key === "" ? o : isObj(o) ? o[key] : undefined);
const setKey = (o: unknown, key: string, v: unknown): unknown => (key === "" ? (isObj(v) && isObj(o) ? { ...o, ...v } : v) : { ...(isObj(o) ? o : {}), [key]: v });

/** Mensaje de error de esta ruta o de cualquier subruta (para listas). */
const errorAt = (errors: Errors, path: string) => errors[path] ?? errors[`${path}.src`] ?? undefined;

export function ObjectEditor({ fields, value, onChange, errors, path, collections, idPrefix }: {
  fields: FieldDesc[];
  value: unknown;
  onChange: (v: unknown) => void;
  errors: Errors;
  path: string;
  collections: Option[];
  idPrefix: string;
}) {
  return (
    <>
      {fields.map((f) => (
        <FieldEditor
          key={f.key || f.label}
          field={f}
          value={getKey(value, f.key)}
          onChange={(v) => onChange(setKey(value, f.key, v))}
          errors={errors}
          path={join(path, f.key)}
          collections={collections}
          idPrefix={idPrefix}
        />
      ))}
    </>
  );
}

function Label({ htmlFor, children, count, max }: { htmlFor: string; children: string; count?: number; max?: number }) {
  return (
    <label htmlFor={htmlFor} className="field-label cms-label">
      <span>{children}</span>
      {max !== undefined && count !== undefined ? <small className={cn("cms-count", count > max && "is-over")}>{count}/{max}</small> : null}
    </label>
  );
}

function Msg({ id, error, hint }: { id: string; error?: string; hint?: string }) {
  if (error) return <p id={id} className="field-msg field-msg--error" role="alert">{error}</p>;
  if (hint) return <p id={id} className="field-msg">{hint}</p>;
  return null;
}

function FieldEditor({ field: f, value, onChange, errors, path, collections, idPrefix }: {
  field: FieldDesc;
  value: unknown;
  onChange: (v: unknown) => void;
  errors: Errors;
  path: string;
  collections: Option[];
  idPrefix: string;
}) {
  const id = `${idPrefix}-${path.replace(/\./g, "-") || "v"}`;
  const err = errors[path];
  const describedBy = err || ("hint" in f && f.hint) ? `${id}-msg` : undefined;

  switch (f.kind) {
    case "text": {
      const v = str(value);
      const props = { id, value: v, className: cn("input", f.rows ? "input--area" : false, err && "is-invalid"), "aria-invalid": Boolean(err), "aria-describedby": describedBy, maxLength: f.max + 40 };
      return (
        <div className={cn("field-group", err && "has-error")}>
          <Label htmlFor={id} count={v.length} max={f.max}>{f.label}</Label>
          {f.rich ? <RichToolbar targetId={id} value={v} onChange={onChange} /> : null}
          {f.rows ? <textarea rows={f.rows} {...props} onChange={(e) => onChange(e.target.value)} /> : <input type="text" {...props} onChange={(e) => onChange(e.target.value)} />}
          <Msg id={`${id}-msg`} error={err} hint={f.hint ?? (f.rich ? "Línea en blanco = párrafo nuevo. Usa los botones para subtítulos, negrita, listas y enlaces." : f.tokens ? "Admite variables como {envio_gratis_desde}." : undefined)} />
        </div>
      );
    }
    case "select":
      return (
        <div className={cn("field-group", err && "has-error")}>
          <Label htmlFor={id}>{f.label}</Label>
          <select id={id} className={cn("input input--select", err && "is-invalid")} value={str(value)} aria-invalid={Boolean(err)} aria-describedby={describedBy} onChange={(e) => onChange(f.numeric ? Number(e.target.value) : e.target.value)}>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <Msg id={`${id}-msg`} error={err} hint={f.hint} />
        </div>
      );
    case "date":
      return (
        <div className={cn("field-group", err && "has-error")}>
          <Label htmlFor={id}>{f.label}</Label>
          <input id={id} type="date" className={cn("input", err && "is-invalid")} value={str(value)} aria-invalid={Boolean(err)} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />
          <Msg id={`${id}-msg`} error={err} />
        </div>
      );
    case "link": {
      const o = isObj(value) ? value : {};
      const set = (k: string, v: string) => onChange({ ...o, [k]: v });
      const e = (k: string) => errors[join(path, k)];
      return (
        <fieldset className="cms-fs">
          <legend>{f.label}</legend>
          <div className="aform__grid">
            <div className={cn("field-group", e("label") && "has-error")}>
              <Label htmlFor={`${id}-label`} count={str(o.label).length} max={60}>Texto</Label>
              <input id={`${id}-label`} className={cn("input", e("label") && "is-invalid")} value={str(o.label)} aria-invalid={Boolean(e("label"))} onChange={(ev) => set("label", ev.target.value)} />
              <Msg id={`${id}-label-msg`} error={e("label")} hint={f.tokens ? "Admite variables, p. ej. {total_modelos}." : undefined} />
            </div>
            <div className={cn("field-group", e("href") && "has-error")}>
              <Label htmlFor={`${id}-href`}>Destino</Label>
              <HrefPicker id={`${id}-href`} label={f.label} value={str(o.href)} error={e("href")} onChange={(href, name) => onChange({ ...o, href, ...(name && !str(o.label).trim() ? { label: name.slice(0, 60) } : {}) })} />
              <Msg id={`${id}-href-msg`} error={e("href")} />
            </div>
          </div>
          {f.fallback ? (
            <div className="field-group">
              <Label htmlFor={`${id}-fb`}>Texto alternativo (si una variable queda vacía)</Label>
              <input id={`${id}-fb`} className="input" value={str(o.fallback_label)} onChange={(ev) => set("fallback_label", ev.target.value)} />
            </div>
          ) : null}
        </fieldset>
      );
    }
    case "collections": {
      if (typeof value === "string" || value === undefined) {
        return (
          <div className={cn("field-group", err && "has-error")}>
            <Label htmlFor={id}>{f.label}</Label>
            <select id={id} className={cn("input input--select", err && "is-invalid")} value={str(value)} aria-invalid={Boolean(err)} onChange={(e) => onChange(e.target.value)}>
              <option value="">—</option>
              {collections.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <Msg id={`${id}-msg`} error={err} hint={f.hint} />
          </div>
        );
      }
      const picked = Array.isArray(value) ? value.map(str) : [];
      const toggle = (slug: string) => onChange(picked.includes(slug) ? picked.filter((s) => s !== slug) : [...picked, slug]);
      return (
        <fieldset className="cms-fs">
          <legend>{f.label}</legend>
          <div className="chips">
            {collections.map((o) => (
              <label key={o.value} className={cn("chip chip--check", picked.includes(o.value) && "is-on")}>
                <input type="checkbox" className="sr-only" checked={picked.includes(o.value)} onChange={() => toggle(o.value)} />
                {o.label}{picked.includes(o.value) ? <small>#{picked.indexOf(o.value) + 1}</small> : null}
              </label>
            ))}
          </div>
          {f.hint ? <p className="field-msg">{f.hint}</p> : null}
        </fieldset>
      );
    }
    case "href":
      return (
        <div className={cn("field-group", err && "has-error")}>
          <Label htmlFor={id}>{f.label}</Label>
          <HrefPicker id={id} label={f.label} value={str(value)} error={err} optional={f.optional} onChange={(href) => onChange(href)} />
          <Msg id={`${id}-msg`} error={err} hint={f.hint} />
        </div>
      );
    case "imageSrc":
      return <ImageField id={id} label={f.label} value={{ src: str(value), alt: "", focal: "" }} onChange={(v) => onChange(v.src)} errors={{ src: err }} srcOnly />;
    case "image": {
      const o = isObj(value) ? value : {};
      return (
        <ImageField
          id={id}
          label={f.label}
          minWidth={f.minWidth}
          optional={f.optional}
          value={{ src: str(o.src), alt: str(o.alt), focal: str(o.focal) }}
          onChange={(v) => onChange({ ...o, ...v })}
          errors={{ src: errors[join(path, "src")], alt: errors[join(path, "alt")], focal: errors[join(path, "focal")] }}
        />
      );
    }
    case "group":
      return (
        <fieldset className="cms-fs">
          <legend>{f.label}</legend>
          {f.hint ? <p className="field-msg">{f.hint}</p> : null}
          <ObjectEditor fields={f.fields} value={isObj(value) ? value : {}} onChange={onChange} errors={errors} path={path} collections={collections} idPrefix={idPrefix} />
        </fieldset>
      );
    case "list":
      return <ListField field={f} value={value} onChange={onChange} errors={errors} path={path} collections={collections} idPrefix={idPrefix} err={err} />;
  }
}

/** Resumen de un bloque para su fila: el primer texto con contenido (título, texto, etiqueta…). */
function blockSummary(item: unknown): string {
  if (typeof item === "string") return item;
  if (!isObj(item)) return "";
  for (const k of ["title", "title1", "heading", "label", "text", "eyebrow", "name", "body"]) {
    const v = str(item[k]).trim();
    if (v) return v;
  }
  for (const v of Object.values(item)) if (typeof v === "string" && v.trim() && !v.startsWith("/") && !v.startsWith("http")) return v.trim();
  return "";
}

/** Lista de bloques como en Shopify: cada uno es una fila que se abre de a uno (diapositivas, botones, beneficios…). */
function ListField({ field: f, value, onChange, errors, path, collections, idPrefix, err }: {
  field: Extract<FieldDesc, { kind: "list" }>;
  value: unknown;
  onChange: (v: unknown) => void;
  errors: Errors;
  path: string;
  collections: Option[];
  idPrefix: string;
  err?: string;
}) {
  const items = Array.isArray(value) ? value : [];
  const onBlockOpen = useContext(BlockOpenContext);
  const openAt = (i: number | null) => {
    setOpen(i);
    if (i !== null) onBlockOpen?.(path, i);
  };
  // Con un solo bloque se muestra abierto; si hay varios, todos cerrados hasta que se elige uno.
  const [open, setOpen] = useState<number | null>(items.length === 1 ? 0 : null);
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
    if (open === i) setOpen(j);
    else if (open === j) setOpen(i);
  };
  const remove = (i: number) => {
    onChange(items.filter((_, k) => k !== i));
    setOpen((o) => (o === null || o === i ? null : o > i ? o - 1 : o));
  };
  const noun = f.item.toLowerCase();
  return (
    <fieldset className={cn("cms-fs cms-list", err && "has-error")}>
      <legend>{f.label} <small>({items.length}/{f.max})</small></legend>
      {err ? <p className="field-msg field-msg--error" role="alert">{err}</p> : null}
      <ol className="cms-list__items">
        {items.map((item, i) => {
          const isOpen = open === i || Boolean(errorAt(errors, join(path, String(i))));
          const summary = blockSummary(item);
          const bodyId = `${idPrefix}-${path.replace(/\./g, "-")}-${i}`;
          return (
            <li key={i} className={cn("cms-list__item", isOpen && "is-open", errorAt(errors, join(path, String(i))) && "has-error")}>
              <div className="cms-list__bar">
                <button type="button" className="cms-list__head" aria-expanded={isOpen} aria-controls={bodyId} onClick={() => openAt(isOpen ? null : i)}>
                  <svg className="cms-list__chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  <strong>{f.item} {i + 1}</strong>
                  {summary ? <span className="cms-list__sum">{summary}</span> : null}
                </button>
                <span className="cms-list__tools">
                  <button type="button" className="cms-icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir ${noun} ${i + 1}`}>↑</button>
                  <button type="button" className="cms-icon" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`Bajar ${noun} ${i + 1}`}>↓</button>
                  <button type="button" className="cms-icon cms-icon--danger" onClick={() => remove(i)} aria-label={`Quitar ${noun} ${i + 1}`}>✕</button>
                </span>
              </div>
              {isOpen ? (
                <div id={bodyId} className="cms-list__body">
                  <ObjectEditor fields={f.fields} value={item} onChange={(v) => onChange(items.map((x, k) => (k === i ? v : x)))} errors={errors} path={join(path, String(i))} collections={collections} idPrefix={idPrefix} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {items.length < f.max ? <button type="button" className="chip chip--sm" onClick={() => { onChange([...items, f.blank()]); openAt(items.length); }}>+ Agregar {noun}</button> : null}
    </fieldset>
  );
}

/* -------------------------------- imagen -------------------------------- */

type ImgValue = { src: string; alt: string; focal: string };

/** Subida a Storage (webp), alt obligatorio y punto focal con un clic sobre la foto. */
export function ImageField({ id, label, value, onChange, errors, minWidth, srcOnly = false, optional = false }: {
  id: string;
  label: string;
  value: ImgValue;
  onChange: (v: ImgValue) => void;
  errors: { src?: string; alt?: string; focal?: string };
  minWidth?: number;
  srcOnly?: boolean;
  /** Se puede dejar sin foto (muestra "Quitar foto"). */
  optional?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [library, setLibrary] = useState<{ status: "closed" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; files: Array<{ url: string; name: string }> }>({ status: "closed" });
  const openLibrary = () => {
    if (library.status !== "closed") {
      setLibrary({ status: "closed" });
      return;
    }
    setLibrary({ status: "loading" });
    void listSiteImages().then((r) => setLibrary(r.ok && r.data ? { status: "ready", files: r.data } : { status: "error", message: r.message }));
  };
  const [msg, setMsg] = useState<{ tone: "error" | "warn" | "ok"; text: string } | null>(null);
  const uid = useId();

  const upload = (file: File) => {
    const fd = new FormData();
    fd.set("file", file);
    if (minWidth) fd.set("minWidth", String(minWidth));
    setMsg(null);
    start(async () => {
      const r = await uploadSiteImage(fd);
      if (!r.ok || !r.data) {
        setMsg({ tone: "error", text: r.message });
        return;
      }
      onChange({ ...value, src: r.data.url });
      setMsg(r.data.warnings.length ? { tone: "warn", text: r.data.warnings.join(" ") } : { tone: "ok", text: `Foto subida (${r.data.width}×${r.data.height}, ${r.data.kb} KB).` });
    });
  };

  const setFocal = (e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    onChange({ ...value, focal: `${Math.min(100, Math.max(0, x))}% ${Math.min(100, Math.max(0, y))}%` });
  };

  const [fx, fy] = (value.focal || "50% 50%").split(" ");
  return (
    <fieldset className={cn("cms-fs cms-img", (errors.src || errors.alt) && "has-error")}>
      <legend>{label}</legend>
      <div className="cms-img__row">
        {value.src ? (
          srcOnly ? (
            <span className="cms-img__thumb">
              {/* eslint-disable-next-line @next/next/no-img-element -- miniatura del panel */}
              <img src={value.src} alt="" />
            </span>
          ) : (
            <button type="button" className="cms-img__thumb cms-img__thumb--focal" onClick={setFocal} aria-label="Elegir punto focal: toca la parte de la foto que siempre debe verse">
              {/* eslint-disable-next-line @next/next/no-img-element -- miniatura del panel */}
              <img src={value.src} alt="" style={{ objectPosition: value.focal || undefined }} />
              {value.focal ? <i className="cms-img__dot" style={{ left: fx, top: fy }} aria-hidden="true" /> : null}
            </button>
          )
        ) : (
          <span className="cms-img__thumb cms-img__thumb--empty">Sin foto</span>
        )}
        <div className="cms-img__side">
          <input ref={fileRef} id={`${id}-file`} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
          <button type="button" className="chip" onClick={() => fileRef.current?.click()} disabled={pending} aria-busy={pending}>
            {pending ? "Subiendo…" : value.src ? "Cambiar foto" : "Subir foto"}
          </button>
          <button type="button" className="chip chip--sm chip--ghost" onClick={openLibrary} aria-expanded={library.status !== "closed"}>Elegir de la biblioteca</button>
          {optional && value.src ? <button type="button" className="chip chip--sm chip--ghost" onClick={() => onChange({ src: "", alt: "", focal: "" })}>Quitar foto</button> : null}
          {!srcOnly && value.focal ? <button type="button" className="chip chip--sm chip--ghost" onClick={() => onChange({ ...value, focal: "" })}>Quitar punto focal</button> : null}
          {!srcOnly ? <p className="field-msg">{value.focal ? `Punto focal: ${value.focal}` : "Toca la foto para fijar el punto focal (opcional)."}</p> : null}
        </div>
      </div>
      {library.status === "loading" ? <p className="field-msg" role="status">Cargando fotos…</p> : null}
      {library.status === "error" ? <p className="field-msg field-msg--error" role="alert">{library.message}</p> : null}
      {library.status === "ready" ? (
        library.files.length ? (
          <ul className="cms-lib" aria-label="Fotos subidas">
            {library.files.map((f) => (
              <li key={f.url}>
                <button type="button" className={cn("cms-lib__item", f.url === value.src && "is-on")} onClick={() => { onChange({ ...value, src: f.url }); setLibrary({ status: "closed" }); }} aria-label={`Usar ${f.name}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- miniatura del panel */}
                  <img src={f.url} alt="" loading="lazy" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="field-msg">Aún no hay fotos subidas. Usa “Subir foto”.</p>
        )
      ) : null}
      {msg ? <p className={cn("field-msg", msg.tone === "error" && "field-msg--error", msg.tone === "ok" && "field-msg--ok", msg.tone === "warn" && "cms-warn")} role={msg.tone === "error" ? "alert" : "status"}>{msg.text}</p> : null}
      {errors.src ? <p className="field-msg field-msg--error" role="alert">{errors.src}</p> : null}
      {!srcOnly ? (
        <div className={cn("field-group", errors.alt && "has-error")}>
          <Label htmlFor={`${id}-alt-${uid}`} count={value.alt.length} max={180}>Texto alternativo (obligatorio)</Label>
          <input id={`${id}-alt-${uid}`} className={cn("input", errors.alt && "is-invalid")} value={value.alt} aria-invalid={Boolean(errors.alt)} placeholder="Ej.: Mujer con anteojos de sol carey en la playa" onChange={(e) => onChange({ ...value, alt: e.target.value })} />
          {errors.alt ? <p className="field-msg field-msg--error" role="alert">{errors.alt}</p> : <p className="field-msg">Describe la foto: lo leen Google y las personas con lector de pantalla.</p>}
        </div>
      ) : null}
      <details className="cms-img__url">
        <summary>Usar una ruta existente</summary>
        <input aria-label={`Ruta de la foto: ${label}`} className="input input--sm" value={value.src} spellCheck={false} autoCapitalize="none" onChange={(e) => onChange({ ...value, src: e.target.value.trim() })} />
      </details>
    </fieldset>
  );
}

/* ------------------------------ texto con formato ------------------------------ */

/** Botones que envuelven la selección con el formato simple que entiende el sitio (## , **, - , [](…)). */
function RichToolbar({ targetId, value, onChange }: { targetId: string; value: string; onChange: (v: string) => void }) {
  const apply = (kind: "h2" | "bold" | "list" | "link") => {
    const el = document.getElementById(targetId);
    if (!(el instanceof HTMLTextAreaElement)) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const sel = value.slice(a, b);
    let insert = sel;
    let next = value;
    if (kind === "bold") insert = `**${sel || "texto"}**`;
    if (kind === "link") insert = `[${sel || "texto del enlace"}](/coleccion)`;
    if (kind === "h2" || kind === "list") {
      const lineStart = value.lastIndexOf("\n", a - 1) + 1;
      const prefix = kind === "h2" ? "## " : "- ";
      const block = value.slice(lineStart, b || a);
      const lines = (block || (kind === "h2" ? "Subtítulo" : "Elemento")).split("\n").map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : prefix + l)).join("\n");
      next = value.slice(0, lineStart) + lines + value.slice(b || a);
      onChange(next);
      requestAnimationFrame(() => { el.focus(); el.setSelectionRange(lineStart, lineStart + lines.length); });
      return;
    }
    next = value.slice(0, a) + insert + value.slice(b);
    onChange(next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a, a + insert.length); });
  };
  return (
    <div className="cms-rich" role="toolbar" aria-label="Formato del texto" aria-controls={targetId}>
      <button type="button" onClick={() => apply("h2")} title="Subtítulo (## al inicio de la línea)">Subtítulo</button>
      <button type="button" onClick={() => apply("bold")} title="Negrita (**texto**)"><strong>B</strong></button>
      <button type="button" onClick={() => apply("list")} title="Lista (- al inicio de cada línea)">Lista</button>
      <button type="button" onClick={() => apply("link")} title="Enlace ([texto](/ruta))">Enlace</button>
    </div>
  );
}
