"use client";
import { useActionState, useEffect, useRef, useState, useTransition, type DragEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Banner, Btn, Field, Input, Select, Textarea } from "@/components/ui";
import { initialFormState, type FormState } from "@/lib/form-state";
import { formatCLP, pctOff, slugify } from "@/lib/format";
import { BRAND, plainText, productTitle, truncate } from "@/features/seo/constants";
import type { CollectionView, OptionPresetRow, ProductOption, ProductRow } from "@/lib/supabase/database.types";
import { createProduct, deleteProduct, updateProduct, uploadProductPhotos } from "../actions";
import { cleanOptions, OptionsEditor } from "./options-editor";
import { RichText } from "./rich-text";

type Neighbor = { id: string; name: string } | null;
type Props = {
  product?: ProductRow;
  collections: CollectionView[];
  selected: string[];
  presets?: OptionPresetRow[];
  canDelete?: boolean;
  neighbors?: { prev: Neighbor; next: Neighbor };
  created?: boolean;
};

const FORM_ID = "product-form";
const UPLOAD_ID = "product-photos-upload";

function Card({ title, children, aside, id }: { title: string; children: ReactNode; aside?: ReactNode; id?: string }) {
  return (
    <section className="pcard-ed" aria-labelledby={id}>
      <header className="pcard-ed__head"><h2 id={id} className="pcard-ed__title">{title}</h2>{aside}</header>
      {children}
    </section>
  );
}

/**
 * Editor de producto al estilo Shopify: galería a la izquierda, tarjetas de campos a la derecha
 * y barra fija "Cambios sin guardar" cuando hay algo pendiente. Envía el mismo FormData que antes
 * (createProduct / updateProduct + productSchema), más opciones y características de cristales.
 */
export function ProductForm({ product, collections, selected, presets = [], canDelete, neighbors, created }: Props) {
  const [dirty, setDirty] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(async (prev: FormState, fd: FormData) => {
    const r = await (product ? updateProduct : createProduct)(prev, fd);
    if (r.status === "success") setDirty(false);
    return r;
  }, initialFormState);
  const fe = state.fieldErrors ?? {};

  // Campos controlados (alimentan la vista previa, el ahorro y las opciones).
  const [name, setName] = useState(product?.name ?? "");
  const [slug, setSlug] = useState(product?.slug ?? "");
  const [color, setColor] = useState(product?.color_label ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(String(product?.price_clp ?? ""));
  const [compare, setCompare] = useState(String(product?.compare_price_clp ?? ""));
  const [options, setOptions] = useState<ProductOption[]>(product?.options ?? []);
  const [presetId, setPresetId] = useState<string>(product?.option_preset_id ?? "");
  const [presetPick, setPresetPick] = useState<string>(product?.option_preset_id ?? presets[0]?.id ?? "");
  const [lensInfo, setLensInfo] = useState(product?.lens_info ?? "");
  const [active, setActive] = useState(product?.active ?? true);
  const [photos, setPhotos] = useState<string[]>(() => [product?.image_url, ...(product?.gallery_images ?? [])].filter((u): u is string => Boolean(u)));
  // Si el servidor trae fotos nuevas (subida) y no hay cambios pendientes, se toman.
  const [seen, setSeen] = useState(product?.updated_at);
  if (product && product.updated_at !== seen) {
    setSeen(product.updated_at);
    if (!dirty) {
      setPhotos([product.image_url, ...product.gallery_images].filter((u): u is string => Boolean(u)));
      setActive(product.active);
    }
  }

  const descRef = useRef<HTMLTextAreaElement>(null);
  const [descPreview, setDescPreview] = useState(false);
  // La subida de fotos va en su propio formulario (fuera del de producto: los formularios no se anidan).
  const [upState, upload, uploading] = useActionState(uploadProductPhotos, initialFormState);
  const [deleting, startDelete] = useTransition();
  const [deleteState, setDeleteState] = useState<FormState>(initialFormState);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const touch = () => setDirty(true);
  const preset = presets.find((p) => p.id === presetId) ?? null;
  const priceN = Number(price) || 0;
  const compareN = Number(compare) || 0;
  const saving = compareN > priceN ? compareN - priceN : 0;
  const seoTitle = `${productTitle({ name: name || "Nombre del producto", color_label: color || null })} | ${BRAND}`;
  const seoDesc = truncate(plainText(description) || "Agrega una descripción: es lo que Google muestra bajo el título.", 155);

  function discard() {
    setName(product?.name ?? ""); setSlug(product?.slug ?? ""); setColor(product?.color_label ?? "");
    setDescription(product?.description ?? ""); setPrice(String(product?.price_clp ?? "")); setCompare(String(product?.compare_price_clp ?? ""));
    setOptions(product?.options ?? []); setPresetId(product?.option_preset_id ?? ""); setLensInfo(product?.lens_info ?? "");
    setActive(product?.active ?? true);
    setPhotos([product?.image_url, ...(product?.gallery_images ?? [])].filter((u): u is string => Boolean(u)));
    setFormKey((k) => k + 1);
    setDirty(false);
  }

  /** Barra de formato mínima: el texto se guarda plano y la ficha lo convierte en viñetas y separadores. */
  function format(kind: "bullet" | "rule" | "heading" | "bold" | "table") {
    const el = descRef.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    let next: string;
    if (kind === "bullet") {
      const start = value.lastIndexOf("\n", a - 1) + 1;
      const block = value.slice(start, b).split("\n").map((l) => (l.trim() ? `• ${l.replace(/^[•·\-–]\s*/, "")}` : l)).join("\n\n");
      next = value.slice(0, start) + block + value.slice(b);
    } else if (kind === "heading") {
      const start = value.lastIndexOf("\n", a - 1) + 1;
      const line = value.slice(start).split("\n")[0];
      next = value.slice(0, start) + (line.startsWith("## ") ? line.slice(3) : `## ${line}`) + value.slice(start + line.length);
    } else if (kind === "bold") {
      const sel = value.slice(a, b) || "texto";
      next = `${value.slice(0, a)}**${sel}**${value.slice(b)}`;
    } else if (kind === "table") {
      next = `${value.slice(0, b).replace(/\s*$/, "")}\n\n| Columna 1 | Columna 2 |\n| --- | --- |\n| Dato | Detalle |\n| Dato | Detalle |\n\n${value.slice(b).replace(/^\s*/, "")}`;
    } else {
      next = `${value.slice(0, b)}\n\n__________\n\n${value.slice(b)}`;
    }
    setDescription(next);
    touch();
    requestAnimationFrame(() => el.focus());
  }

  function applyPreset() {
    const p = presets.find((x) => x.id === presetPick);
    if (!p) return;
    setOptions(p.options);
    setPresetId(p.id);
    touch();
  }

  return (
    <div className="peditor">
      {product ? (
        <header className="peditor__top">
          <div className="peditor__crumbs">
            <Link href="/admin/productos" className="peditor__back">← Productos</Link>
            <nav className="peditor__nav" aria-label="Otros productos">
              {neighbors?.prev ? <Link href={`/admin/productos/${neighbors.prev.id}`} className="peditor__arrow" aria-label={`Anterior: ${neighbors.prev.name}`} title={neighbors.prev.name}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></Link> : <span className="peditor__arrow is-off" aria-hidden="true" />}
              {neighbors?.next ? <Link href={`/admin/productos/${neighbors.next.id}`} className="peditor__arrow" aria-label={`Siguiente: ${neighbors.next.name}`} title={neighbors.next.name}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></Link> : <span className="peditor__arrow is-off" aria-hidden="true" />}
            </nav>
          </div>
          <div className="peditor__titlebar">
            <h1 className="h2 peditor__h1">{product.name}</h1>
            {product.active ? <span className="tag tag--ok tag--live">Activo</span> : <span className="tag tag--info">Borrador</span>}
            <div className="peditor__actions">
              <a href={`/lentes/${product.slug}`} className="link-underline" target="_blank" rel="noopener">Ver en la tienda ↗</a>
            </div>
          </div>
          {created ? <Banner tone="success">Producto creado. Ahora puedes subir fotos.</Banner> : null}
        </header>
      ) : (
        <header className="peditor__top">
          <Link href="/admin/productos" className="peditor__back">← Productos</Link>
          <h1 className="h2 peditor__h1">Nuevo producto</h1>
        </header>
      )}

      {/* Como Shopify: columna principal (título, multimedia, precio, inventario…) y columna derecha (estado y organización). */}
      <form key={formKey} id={FORM_ID} action={action} className="peditor__grid" noValidate onInput={touch}>
        <div className="peditor__fields">
          {product ? <input type="hidden" name="id" value={product.id} /> : null}
          <input type="hidden" name="image_url" value={photos[0] ?? ""} />
          <input type="hidden" name="gallery_images" value={photos.slice(1).join("\n")} />
          <input type="hidden" name="options" value={JSON.stringify(cleanOptions(options))} />
          <input type="hidden" name="option_preset_id" value={presetId} />
          {active ? <input type="hidden" name="active" value="on" /> : null}

          <Card title="Título y descripción" id="pc-title">
            <Field label="Nombre" name="name" error={fe.name}><Input name="name" value={name} onChange={(e) => { setName(e.target.value); if (!product) setSlug(slugify(e.target.value)); }} required error={fe.name} /></Field>
            <div className="field-group">
              <span className="field-label" id="desc-label">Descripción</span>
              <div className="rte" role="group" aria-labelledby="desc-label">
                <div className="rte__bar" role="toolbar" aria-label="Formato">
                  <button type="button" className="rte__btn" onClick={() => format("bullet")}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.5" cy="6" r="1.2" fill="currentColor" /><circle cx="4.5" cy="14" r="1.2" fill="currentColor" /><path d="M8 6h8M8 14h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>Viñetas</button>
                  <button type="button" className="rte__btn" onClick={() => format("rule")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>Separador</button>
                  <button type="button" className="rte__btn" onClick={() => format("heading")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4v12M12 4v12M4 10h8M15 9l2-1v8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" /></svg>Subtítulo</button>
                  <button type="button" className="rte__btn" onClick={() => format("bold")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinejoin="round" /></svg>Negrita</button>
                  <button type="button" className="rte__btn" onClick={() => format("table")}><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.5" stroke="currentColor" strokeWidth="1.5" fill="none" /><path d="M3 8h14M3 12h14M9 4v12" stroke="currentColor" strokeWidth="1.5" /></svg>Tabla</button>
                  <button type="button" className={`rte__btn rte__btn--end${descPreview ? " is-on" : ""}`} aria-pressed={descPreview} onClick={() => setDescPreview((v) => !v)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" stroke="currentColor" strokeWidth="1.5" fill="none" /><circle cx="10" cy="10" r="2.2" fill="currentColor" /></svg>Vista previa</button>
                </div>
                <textarea ref={descRef} id="description" name="description" rows={descPreview ? 6 : 10} className={`input input--area${fe.description ? " is-invalid" : ""}`} value={description} onChange={(e) => setDescription(e.target.value)} aria-invalid={Boolean(fe.description)} aria-labelledby="desc-label" />
                {descPreview ? (
                  <div className="rte__preview product__desc" aria-label="Vista previa de la descripción">
                    {description.trim() ? <RichText text={description} /> : <p className="field-msg">La descripción está vacía.</p>}
                  </div>
                ) : null}
              </div>
              {fe.description ? <p className="field-msg field-msg--error" role="alert">{fe.description}</p> : null}
              <p className="field-msg">Una línea en blanco separa párrafos. “## ” al inicio = subtítulo, “•” = viñeta, **texto** = negrita. Tabla: líneas que empiezan con “|” (la línea “| --- |” marca el encabezado).</p>
            </div>
            <Field label="Destacados de la ficha (uno por línea)" name="features" error={fe.features}><Textarea name="features" rows={3} defaultValue={(product?.features ?? []).join("\n")} placeholder={"Polarizado\nUV 400"} /></Field>
          </Card>

          <Gallery product={product} photos={photos} name={name} dirty={dirty} onChange={(p) => { setPhotos(p); touch(); }} upState={upState} uploading={uploading} />

          <Card title="Precio" id="pc-price">
            <div className="aform__grid">
              <Field label="Precio (CLP)" name="price_clp" error={fe.price_clp}><Input name="price_clp" type="number" inputMode="numeric" min={0} step={10} value={price} onChange={(e) => setPrice(e.target.value)} required error={fe.price_clp} /></Field>
              <Field label="Precio comparativo (tachado)" name="compare_price_clp" hint="Opcional. Debe ser mayor al precio." error={fe.compare_price_clp}><Input name="compare_price_clp" type="number" inputMode="numeric" min={0} step={10} value={compare} onChange={(e) => setCompare(e.target.value)} error={fe.compare_price_clp} /></Field>
            </div>
            <p className="peditor__saving" aria-live="polite">{saving > 0 ? <>El cliente ahorra <strong>{formatCLP(saving)}</strong> (−{pctOff(priceN, compareN)}%).</> : compareN && compareN <= priceN ? "El precio comparativo debe ser mayor al precio para mostrarse." : "Sin precio comparativo: no se muestra descuento."}</p>
          </Card>

          <Card title="Inventario" id="pc-stock">
            <div className="aform__grid">
              <Field label="Stock" name="stock" error={fe.stock}><Input name="stock" type="number" inputMode="numeric" min={0} defaultValue={product?.stock ?? 0} required error={fe.stock} /></Field>
              <Field label="SKU" name="sku" error={fe.sku}><Input name="sku" defaultValue={product?.sku ?? ""} required error={fe.sku} autoCapitalize="characters" /></Field>
            </div>
          </Card>

          <Card title="Opciones" id="pc-opts" aside={preset ? <span className="tag tag--info">Preset: {preset.name}</span> : null}>
            <p className="muted">Lo que el cliente elige antes de comprar (p. ej. el aumento). La elección se ve en el carro, el pedido y los correos; el recargo se valida en el servidor.</p>
            {presets.length ? (
              <div className="peditor__preset">
                <label className="sr-only" htmlFor="preset-pick">Preset</label>
                <select id="preset-pick" className="input input--select input--sm" value={presetPick} onChange={(e) => setPresetPick(e.target.value)}>
                  {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button type="button" className="chip chip--sm" onClick={applyPreset} disabled={!presetPick}>Aplicar preset</button>
              </div>
            ) : null}
            <OptionsEditor value={options} onChange={(o) => { setOptions(o); setPresetId(""); touch(); }} error={fe.options} />
          </Card>

          <Card title="Características de los cristales" id="pc-lens">
            <Field label="Texto (una viñeta por línea con “•”)" name="lens_info" hint={preset?.lens_info ? `Vacío = usa el texto del preset “${preset.name}”.` : "Vacío = no se muestra el recuadro."} error={fe.lens_info}>
              <Textarea name="lens_info" rows={5} maxLength={1200} value={lensInfo} onChange={(e) => setLensInfo(e.target.value)} placeholder={preset?.lens_info ?? "Incluye Cristales Orgánicos CR-39 sin costo adicional:\n• Tratamiento antirreflejo y antirrayas"} error={fe.lens_info} />
            </Field>
            {!lensInfo && preset?.lens_info ? <button type="button" className="chip chip--sm" onClick={() => { setLensInfo(preset.lens_info ?? ""); touch(); }}>Personalizar a partir del preset</button> : null}
          </Card>

          <Card title="Vista previa en buscadores" id="pc-seo">
            <div className="seoprev" aria-label="Así se vería en Google">
              <p className="seoprev__url">allister-eyewear.vercel.app › lentes › {slug || "…"}</p>
              <p className="seoprev__title">{truncate(seoTitle, 65)}</p>
              <p className="seoprev__desc">{seoDesc}</p>
            </div>
            <Field label="Dirección web" name="slug" error={fe.slug}><Input name="slug" value={slug} onChange={(e) => setSlug(e.target.value)} required error={fe.slug} /></Field>
          </Card>

          {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
          {state.status === "success" && state.message && !dirty ? <Banner tone="success">{state.message}</Banner> : null}
          {product && canDelete ? (
            <div className="peditor__danger">
              <button type="button" className="link-underline danger" disabled={deleting} aria-busy={deleting} onClick={() => { if (confirm("¿Borrar este producto? Si tiene pedidos no se podrá.")) startDelete(async () => setDeleteState(await deleteProduct(product.id))); }}>{deleting ? "Borrando…" : "Borrar producto"}</button>
              {deleteState.status === "error" && deleteState.message ? <Banner tone="error">{deleteState.message}</Banner> : null}
            </div>
          ) : null}
        </div>

        <aside className="peditor__side" aria-label="Estado y organización">
          <Card title="Estado" id="pc-status">
            <label className="sr-only" htmlFor="pc-status-select">Estado</label>
            <select id="pc-status-select" className="input input--select" value={active ? "activo" : "borrador"} onChange={(e) => { setActive(e.target.value === "activo"); touch(); }}>
              <option value="activo">Activo</option>
              <option value="borrador">Borrador</option>
            </select>
            <p className="field-msg">{active ? "Se ve en la tienda." : "Oculto: no aparece en la tienda."}</p>
            <label className="check check--dark"><input type="checkbox" name="featured" defaultChecked={product?.featured ?? false} /> <span>Destacado en portada</span></label>
          </Card>

          <Card title="Organización" id="pc-org">
            <Field label="Tipo de producto" name="kind" error={fe.kind}>
              <Select name="kind" defaultValue={product?.kind ?? "sol"}><option value="sol">Sol</option><option value="optico">Óptico</option><option value="lectura">Lectura</option></Select>
            </Field>
            <fieldset className="aform__fs">
              <legend>Colecciones</legend>
              <div className="chips">
                {collections.map((c) => (
                  <label key={c.id} className="chip chip--check"><input type="checkbox" name="collections" value={c.id} defaultChecked={selected.includes(c.id)} /> {c.name}</label>
                ))}
              </div>
            </fieldset>
            <Field label="Etiquetas (separadas por coma)" name="tags" error={fe.tags}><Input name="tags" defaultValue={(product?.tags ?? []).join(", ")} /></Field>
            <Field label="Modelo (agrupa colores)" name="model_code" hint="Mismo código = mismo modelo en otros colores." error={fe.model_code}><Input name="model_code" defaultValue={product?.model_code ?? ""} error={fe.model_code} /></Field>
            <div className="aform__grid">
              <Field label="Color" name="color_label" error={fe.color_label}><Input name="color_label" value={color} onChange={(e) => setColor(e.target.value)} error={fe.color_label} /></Field>
              <Field label="Muestra de color" name="color_hex" error={fe.color_hex}><Input name="color_hex" type="color" className="input--color" defaultValue={product?.color_hex ?? "#000000"} error={fe.color_hex} /></Field>
            </div>
          </Card>
        </aside>
      </form>
      {product ? <form id={UPLOAD_ID} action={upload} hidden /> : null}

      {dirty || !product ? (
        <div className="savebar" role="region" aria-label="Guardar cambios">
          <p className="savebar__msg">{product ? "Cambios sin guardar" : "Producto nuevo"}</p>
          <div className="savebar__btns">
            {product ? <button type="button" className="savebar__discard" onClick={discard} disabled={pending}>Descartar</button> : null}
            <Btn type="submit" form={FORM_ID} loading={pending} icon={false}>{product ? "Guardar" : "Crear producto"}</Btn>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Galería: arrastrar para ordenar, elegir principal, quitar y subir. Se guarda con el formulario. */
function Gallery({ product, photos, name, dirty, onChange, upState, uploading }: { product?: ProductRow; photos: string[]; name: string; dirty: boolean; onChange: (p: string[]) => void; upState: FormState; uploading: boolean }) {
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= photos.length) return;
    const next = [...photos];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    onChange(next);
  };
  const onDrop = (e: DragEvent, to: number) => { e.preventDefault(); if (drag !== null) move(drag, to); setDrag(null); };
  const main = photos[0];
  return (
    <section className="pgal pcard-ed" aria-labelledby="pgal-title">
      <h2 id="pgal-title" className="pcard-ed__title">Multimedia</h2>
      {/* Como Shopify: la principal grande dentro de la grilla; sin fotos, solo el aviso. */}
      {main ? null : <div className="pgal__main pgal__main--empty"><p className="pgal__empty">{product ? "Sin fotos todavía. Súbelas abajo." : "Crea el producto para subir fotos."}</p></div>}
      {photos.length ? (
        <ol className="pgal__grid" aria-label="Orden de las fotos">
          {photos.map((u, i) => (
            <li key={u} className={`pgal__item ${i === 0 ? "is-main" : ""} ${drag === i ? "is-drag" : ""}`} draggable onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, i)}>
              <Image src={u} alt={i === 0 ? `Foto principal de ${name}` : `Foto ${i + 1}`} width={i === 0 ? 320 : 160} height={i === 0 ? 320 : 160} />
              {i === 0 ? <span className="pgal__badge">Principal</span> : null}
              <div className="pgal__tools">
                <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Mover foto ${i + 1} antes`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
                {i > 0 ? <button type="button" onClick={() => move(i, 0)} aria-label={`Usar foto ${i + 1} como principal`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.5l1.9 4 4.3.5-3.2 2.9.9 4.3L10 13l-3.9 2.2.9-4.3L3.8 8l4.3-.5z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg></button> : null}
                <button type="button" onClick={() => { if (confirm("¿Quitar esta foto del producto?")) onChange(photos.filter((_, n) => n !== i)); }} aria-label={`Quitar foto ${i + 1}`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></button>
                <button type="button" onClick={() => move(i, i + 1)} disabled={i === photos.length - 1} aria-label={`Mover foto ${i + 1} después`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {product ? (
        // Campos del formulario de subida (UPLOAD_ID); no cuentan como cambios del producto.
        <div className="pgal__upload" onInput={(e) => e.stopPropagation()}>
          <input type="hidden" name="id" value={product.id} form={UPLOAD_ID} />
          <input type="file" name="photos" accept="image/*" multiple className="input" aria-label="Fotos a subir" disabled={dirty} form={UPLOAD_ID} />
          <Btn type="submit" form={UPLOAD_ID} loading={uploading} variant="ghost" icon={false} disabled={dirty}>Subir fotos</Btn>
          {dirty ? <p className="field-msg">Guarda o descarta los cambios antes de subir fotos.</p> : <p className="field-msg">Arrastra para ordenar. Se optimizan a WebP de 1600 px.</p>}
          {upState.status === "error" && upState.message ? <Banner tone="error">{upState.message}</Banner> : null}
          {upState.status === "success" && upState.message ? <Banner tone="success">{upState.message}</Banner> : null}
        </div>
      ) : null}
    </section>
  );
}
