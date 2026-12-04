"use client";
import { useState } from "react";
import type { Reel } from "../shared";
import { ReelVideo } from "./reel-video";
import { ReelModal } from "./reel-modal";
import { trackReel } from "./reel-client";
import s from "./reels.module.css";

/**
 * Ficha de producto: "Visto en Instagram". El reel vinculado se reproduce silenciado en su tarjeta;
 * al tocarlo se abre con sonido. Prueba social justo al lado del botón de compra.
 */
export function ProductReel({ reel, productName }: { reel: Reel; productName: string }) {
  const [open, setOpen] = useState(false);
  const label = `Reel de ${productName}`;
  const source = reel.permalinkLabel.replace(/^Ver en /, "") || "nuestras redes";
  const expand = () => {
    setOpen(true);
    trackReel(reel.id, "click");
  };
  return (
    <section className={s.pdp} aria-labelledby={`pdp-reel-${reel.id}`} data-testid="product-reel">
      <button type="button" className={s.pdpMedia} onClick={expand} aria-label={`Ver ${label.toLowerCase()} con sonido`}>
        <ReelVideo src={reel.video} poster={reel.poster} label={label} />
        <span className={s.pdpSound} aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" /><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" /></svg>
        </span>
      </button>
      <div className={s.pdpBody}>
        <h2 id={`pdp-reel-${reel.id}`} className={s.pdpKicker}>Visto en {source}</h2>
        <p className={s.pdpBadge}>
          {reel.badge}
          {reel.views ? <><span className={s.dot} aria-hidden="true" /> <span className={s.views}>{reel.views}</span></> : null}
        </p>
        {reel.caption ? <p className={s.pdpCaption}>{reel.caption}</p> : null}
        <div className={s.pdpActions}>
          <button type="button" className={s.pdpPlay} onClick={expand}>Ver el reel</button>
          {reel.permalink ? (
            <a href={reel.permalink} target="_blank" rel="noopener noreferrer" className={s.permalink}>
              {reel.permalinkLabel}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" /></svg>
            </a>
          ) : null}
        </div>
      </div>
      {open ? <ReelModal reel={reel} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}
