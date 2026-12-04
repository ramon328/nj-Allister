"use client";
import { useEffect, useRef, useState } from "react";
import { formatCLP } from "@/lib/format";
import type { Reel, ReelProduct } from "../shared";
import { addFromReel } from "./reel-client";
import s from "./reels.module.css";

/** Acción de compra de un producto del reel: agregar directo o, si tiene opciones (aumento, etc.), elegir en la ficha. */
export function ReelBuy({ p, post, compact = false, onAdded }: { p: ReelProduct; post: string; compact?: boolean; onAdded?: () => void }) {
  const [added, setAdded] = useState(false);
  if (p.stock <= 0) return <a href={`/lentes/${p.slug}`} className={`${s.buy} ${s.buyGhost}`}>Agotado · ver ficha</a>;
  if (p.needsChoice) {
    return <a href={`/lentes/${p.slug}`} className={`${s.buy} ${compact ? s.buyGhost : ""}`} data-reel-cta="choose">Elegir opciones</a>;
  }
  return (
    <button
      type="button"
      className={s.buy}
      data-reel-cta="add"
      onClick={() => {
        if (addFromReel(p, post)) {
          // Desde el reel ampliado se cierra para que se vea el carro que se acaba de abrir.
          if (onAdded) return onAdded();
          setAdded(true);
          setTimeout(() => setAdded(false), 1800);
        }
      }}
    >
      {added ? "Agregado ✓" : "Agregar al carro"}
    </button>
  );
}

export function MiniProduct({ p, post, compact = false, onAdded }: { p: ReelProduct; post: string; compact?: boolean; onAdded?: () => void }) {
  return (
    <div className={s.mini}>
      <a href={`/lentes/${p.slug}`} className={s.miniLink}>
        <span className={s.miniThumb}>
          {/* eslint-disable-next-line @next/next/no-img-element -- miniatura chica del catálogo (fotos de varios orígenes) */}
          {p.image_url ? <img src={p.image_url} alt="" loading="lazy" decoding="async" width={64} height={64} /> : null}
        </span>
        <span className={s.miniText}>
          <span className={s.miniName}>{p.name}</span>
          <span className={s.miniPrice}>
            {formatCLP(p.price_clp)}
            {p.compare_price_clp && p.compare_price_clp > p.price_clp ? <s>{formatCLP(p.compare_price_clp)}</s> : null}
            {p.promo ? <em className={s.promo}>{p.promo}</em> : null}
          </span>
        </span>
      </a>
      <ReelBuy p={p} post={post} compact={compact} onAdded={onAdded} />
    </div>
  );
}

/**
 * Reel ampliado: video con sonido y controles + los productos que aparecen, para comprar sin salir.
 * <dialog> nativo: foco atrapado, Esc cierra y el foco vuelve al botón que lo abrió.
 */
export function ReelModal({ reel, onClose }: { reel: Reel; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    document.body.classList.add("is-locked");
    return () => document.body.classList.remove("is-locked");
  }, []);
  const title = reel.products[0]?.name ?? "Reel";
  return (
    <dialog
      ref={ref}
      className={s.modal}
      aria-labelledby={`reel-${reel.id}-title`}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className={s.modalInner}>
        <div className={s.modalMedia}>
          {reel.video ? (
            <video src={reel.video} poster={reel.poster ?? undefined} className={s.media} controls autoPlay loop playsInline preload="auto" aria-label={`Reel de ${title}`} />
          ) : reel.poster ? (
            // eslint-disable-next-line @next/next/no-img-element -- foto del post (bucket social, webp)
            <img src={reel.images[0] ?? reel.poster} alt={`Publicación de ${title}`} className={s.media} />
          ) : null}
        </div>
        <div className={s.modalBody}>
          <button type="button" className={s.close} onClick={onClose} aria-label="Cerrar">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
          <p className={s.badgeLine}>{reel.badge}{reel.views ? <span> · {reel.views}</span> : null}</p>
          <h2 id={`reel-${reel.id}-title`} className={s.modalTitle}>{reel.products.length > 1 ? "Los lentes de este reel" : title}</h2>
          {reel.caption ? <p className={s.caption}>{reel.caption}</p> : null}
          <ul className={s.modalList}>
            {reel.products.map((p) => <li key={p.id}><MiniProduct p={p} post={reel.id} onAdded={onClose} /></li>)}
          </ul>
          {reel.products.some((p) => p.needsChoice) ? <p className={s.note}>Los lentes con aumento u otras opciones se eligen en su ficha antes de agregarlos.</p> : null}
          {reel.permalink ? (
            <a href={reel.permalink} target="_blank" rel="noopener noreferrer" className={s.permalink}>
              {reel.permalinkLabel}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" /></svg>
            </a>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
