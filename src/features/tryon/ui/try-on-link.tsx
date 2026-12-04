"use client";

import { useRef } from "react";
import { prefetchCriticos } from "../live/assets";

/**
 * Botón "Pruébatelos en vivo" de la ficha. Al primer gesto de intención
 * (pasar el mouse, tocar o enfocar) baja a la caché el detector de cara
 * (~6 MB) y el .glb del lente: al llegar al probador la cámara enciende sin
 * esperar la red. No se hace al cargar la ficha para no gastar datos móviles
 * de quien solo mira el producto.
 */
export function TryOnLink({ href, glb, children }: { href: string; glb: string; children: React.ReactNode }) {
  const done = useRef(false);
  const warm = () => {
    if (done.current) return;
    done.current = true;
    void prefetchCriticos();
    // El .glb va con caché de un año en Storage: este fetch lo deja listo.
    void fetch(glb, { priority: "low" }).then((r) => r.arrayBuffer()).catch(() => {
      done.current = false;
    });
  };
  return (
    <a href={href} className="btn btn--ghost product__tryon" onPointerEnter={warm} onTouchStart={warm} onFocus={warm}>
      {children}
      <span className="btn__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
      </span>
    </a>
  );
}
