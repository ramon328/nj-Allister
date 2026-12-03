"use client";
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./reel-client";
import s from "./reels.module.css";

/**
 * Video vertical de un reel: silenciado, en bucle e inline. El archivo no se pide hasta que el reel se
 * acerca a la pantalla (no compite con el LCP) y se pausa al salir. Con movimiento reducido solo se ve
 * la portada (con un ícono de play): al tocarla se abre el reel ampliado, con controles. `active` (opcional) permite que un carrusel
 * reproduzca un reel a la vez. Va dentro del botón que abre el reel ampliado: aquí no hay controles propios.
 */
export function ReelVideo({ src, poster, label, active = true, className }: { src: string | null; poster: string | null; label: string; active?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const reduced = useReducedMotion();
  const [near, setNear] = useState(false);
  const [inView, setInView] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || !src) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setNear(true);
          setInView(e.intersectionRatio >= 0.5);
        }
      },
      { rootMargin: "300px 0px", threshold: [0, 0.5] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [src]);

  const shouldPlay = Boolean(src) && near && inView && active && !reduced && !failed;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (shouldPlay) {
      el.play().catch(() => {
        /* autoplay bloqueado (modo ahorro): queda la portada con el botón */
      });
    } else el.pause();
  }, [shouldPlay]);

  if (!src || failed) {
    return poster ? (
      // eslint-disable-next-line @next/next/no-img-element -- portada de un archivo del bucket social, ya optimizada en webp
      <img src={poster} alt={label} className={`${s.media} ${className ?? ""}`} loading="lazy" decoding="async" />
    ) : <span className={`${s.media} ${s.mediaPh} ${className ?? ""}`} role="img" aria-label={label} />;
  }

  return (
    <>
      <video
        ref={ref}
        className={`${s.media} ${className ?? ""}`}
        src={near ? src : undefined}
        poster={poster ?? undefined}
        muted
        loop
        playsInline
        preload={near ? "metadata" : "none"}
        aria-label={label}
        onError={() => setFailed(true)}
      />
      {reduced ? (
        <span className={s.playBtn} aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
        </span>
      ) : null}
    </>
  );
}
