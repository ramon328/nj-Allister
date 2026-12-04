"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import { Banner, Btn, Field, Select, Textarea } from "@/components/ui";
import type { MetaAssets, MetaPixel } from "@/lib/meta/api";
import { IG_CAPTION_MAX, IG_CAROUSEL_MAX } from "@/lib/meta/constants";
import { checkInstagramProductTag, disconnectMeta, loadMetaPixels, publishProductToInstagram, saveMetaAssets, type MetaActionResult, type TagCheck } from "../actions";
import s from "./meta.module.css";

export function DisconnectMetaButton({ name }: { name: string }) {
  const [state, setState] = useState<MetaActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <Btn
        type="button"
        variant="ghost"
        className="btn--danger"
        loading={pending}
        onClick={() => {
          if (confirm(`¿Desconectar Meta (${name})? Se quitará la autorización de la app y dejarán de verse los anuncios e Instagram aquí. El pixel del sitio sigue funcionando.`)) start(async () => setState(await disconnectMeta()));
        }}
      >
        Desconectar
      </Btn>
      {state && !state.ok ? <Banner tone="error">{state.message}</Banner> : null}
    </div>
  );
}

type Selected = { business_id: string; ad_account_id: string; page_id: string; pixel_id: string };

/** Selector de activos: cuenta publicitaria, página (+ su Instagram) y pixel. */
export function AssetPicker({ assets, initial, initialPixels }: { assets: MetaAssets; initial: Selected; initialPixels: MetaPixel[] }) {
  const [sel, setSel] = useState<Selected>(initial);
  const [pixels, setPixels] = useState<MetaPixel[]>(initialPixels);
  const [pixelErr, setPixelErr] = useState<string | null>(null);
  const [state, setState] = useState<MetaActionResult | null>(null);
  const [pending, start] = useTransition();
  const [loadingPixels, startPixels] = useTransition();
  const page = assets.pages.find((p) => p.id === sel.page_id);

  const onAccount = (id: string) => {
    setSel((v) => ({ ...v, ad_account_id: id, pixel_id: "" }));
    setPixels([]);
    setPixelErr(null);
    if (!id) return;
    startPixels(async () => {
      const r = await loadMetaPixels(id);
      if (r.ok) {
        setPixels(r.pixels);
        if (r.pixels.length === 1) setSel((v) => ({ ...v, pixel_id: r.pixels[0].id }));
      } else setPixelErr(r.message);
    });
  };

  return (
    <form
      className="aform stack"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setState(await saveMetaAssets(sel)));
      }}
    >
      <h2 className="h4">Activos de Allister</h2>
      <p className="muted">Elige cuáles son de la tienda. Al elegir el pixel, se activa en el sitio (mismo campo que “Seguimiento”).</p>
      <div className={s.picker}>
        <Field label="Portafolio comercial" name="business_id" hint={assets.businesses.length ? undefined : "Sin portafolios visibles (opcional)."}>
          <Select id="business_id" value={sel.business_id} onChange={(e) => setSel((v) => ({ ...v, business_id: e.target.value }))}>
            <option value="">—</option>
            {assets.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
        <Field label="Cuenta publicitaria" name="ad_account_id" hint={assets.adAccounts.length ? undefined : "La cuenta conectada no tiene cuentas publicitarias."}>
          <Select id="ad_account_id" value={sel.ad_account_id} onChange={(e) => onAccount(e.target.value)}>
            <option value="">—</option>
            {assets.adAccounts.map((a) => <option key={a.id} value={a.id}>{a.name || a.id} · {a.currency} ({a.id})</option>)}
          </Select>
        </Field>
        <Field label="Página de Facebook" name="page_id" hint={page ? (page.ig ? `Instagram: @${page.ig.username}` : "Esta página no tiene Instagram profesional vinculado.") : undefined}>
          <Select id="page_id" value={sel.page_id} onChange={(e) => setSel((v) => ({ ...v, page_id: e.target.value }))}>
            <option value="">—</option>
            {assets.pages.map((p) => <option key={p.id} value={p.id}>{p.name}{p.ig ? ` · @${p.ig.username}` : ""}</option>)}
          </Select>
        </Field>
        <Field label="Pixel (conjunto de datos)" name="pixel_id" hint={loadingPixels ? "Cargando pixeles…" : pixelErr ?? (sel.ad_account_id && !pixels.length ? "Esta cuenta no tiene pixeles." : undefined)}>
          <Select id="pixel_id" value={sel.pixel_id} disabled={!sel.ad_account_id || loadingPixels} onChange={(e) => setSel((v) => ({ ...v, pixel_id: e.target.value }))}>
            <option value="">—</option>
            {pixels.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}
          </Select>
        </Field>
      </div>
      <div className={s.row}>
        <Btn type="submit" loading={pending}>Guardar activos</Btn>
      </div>
      {state ? <Banner tone={state.ok ? "success" : "error"}>{state.message}</Banner> : null}
    </form>
  );
}

export type PublishProduct = { id: string; name: string; caption: string; images: string[] };

/** Publicar un producto en Instagram: producto → fotos (orden de clic) → texto → confirmar. */
export function PublishForm({ products, igUsername }: { products: PublishProduct[]; igUsername: string }) {
  const [productId, setProductId] = useState("");
  const product = useMemo(() => products.find((p) => p.id === productId) ?? null, [products, productId]);
  const [picked, setPicked] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [state, setState] = useState<MetaActionResult | null>(null);
  const [pending, start] = useTransition();
  const [tag, setTag] = useState(false);
  const [tagCheck, setTagCheck] = useState<TagCheck | null>(null);
  const [checking, startCheck] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);

  const choose = (id: string) => {
    setProductId(id);
    const p = products.find((x) => x.id === id);
    setPicked(p?.images.slice(0, 1) ?? []);
    setCaption(p?.caption ?? "");
    setState(null);
    setTag(false);
    setTagCheck(null);
    if (!id) return;
    startCheck(async () => {
      const r = await checkInstagramProductTag(id);
      setTagCheck(r);
      setTag(r.ready);
    });
  };
  const toggle = (url: string) => setPicked((v) => (v.includes(url) ? v.filter((x) => x !== url) : v.length >= IG_CAROUSEL_MAX ? v : [...v, url]));
  const publish = () => {
    dialog.current?.close();
    start(async () => setState(await publishProductToInstagram({ productId, images: picked, caption, tag })));
  };

  return (
    <div className="stack">
      <Field label="Producto" name="product">
        <Select id="product" value={productId} onChange={(e) => choose(e.target.value)}>
          <option value="">Elige un producto…</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </Field>

      {product ? (
        <>
          <div>
            <p className="muted">Elige las fotos en el orden en que deben salir ({picked.length}/{IG_CAROUSEL_MAX}). Con más de una se publica un carrusel.</p>
            {product.images.length ? (
              <div className={s.thumbs}>
                {product.images.map((u) => {
                  const i = picked.indexOf(u);
                  return (
                    <button key={u} type="button" className={s.thumb} aria-pressed={i >= 0} onClick={() => toggle(u)} aria-label={i >= 0 ? `Quitar foto ${i + 1}` : "Agregar foto"}>
                      <img src={u} alt="" loading="lazy" />
                      {i >= 0 ? <span>{i + 1}</span> : null}
                    </button>
                  );
                })}
              </div>
            ) : (
              <Banner tone="warn">Este producto no tiene fotos.</Banner>
            )}
          </div>
          <Field label="Texto del post" name="caption" hint={`${caption.length}/${IG_CAPTION_MAX}`}>
            <Textarea id="caption" rows={7} maxLength={IG_CAPTION_MAX} value={caption} onChange={(e) => setCaption(e.target.value)} />
          </Field>
          <div className="stack">
            <label className={s.row}>
              <input type="checkbox" checked={tag} disabled={checking || !tagCheck?.ready} onChange={(e) => setTag(e.target.checked)} />
              <span>Etiquetar el producto en el post (Instagram Shopping)</span>
            </label>
            <small className="muted" aria-live="polite">{checking ? "Revisando el catálogo de Instagram…" : tagCheck?.message}</small>
          </div>
          <div className={s.row}>
            <Btn type="button" loading={pending} disabled={!picked.length || !caption.trim() || checking} onClick={() => dialog.current?.showModal()}>
              Publicar en Instagram
            </Btn>
          </div>
        </>
      ) : null}

      {state ? (
        <Banner tone={state.ok ? "success" : "error"}>
          {state.message}
          {state.permalink ? <> <a href={state.permalink} target="_blank" rel="noreferrer">Ver publicación</a></> : null}
        </Banner>
      ) : null}

      <dialog ref={dialog} className={s.dialog} aria-labelledby="pub-confirm-title">
        <div className="stack">
          <h2 className="h4" id="pub-confirm-title">¿Publicar en @{igUsername}?</h2>
          <p>Se publicará <strong>{product?.name}</strong> con {picked.length} foto{picked.length === 1 ? "" : "s"}{picked.length > 1 ? " (carrusel)" : ""}{tag ? ", con el producto etiquetado" : ""}. Queda visible al tiro para tus seguidores; para borrarla hay que hacerlo desde Instagram.</p>
          <div className={s.row}>
            <Btn type="button" onClick={publish}>Sí, publicar</Btn>
            <Btn type="button" variant="ghost" icon={false} onClick={() => dialog.current?.close()}>Cancelar</Btn>
          </div>
        </div>
      </dialog>
    </div>
  );
}
