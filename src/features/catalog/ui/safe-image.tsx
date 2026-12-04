"use client";
import { useState, type ComponentProps, type ReactNode } from "react";
import Image from "next/image";

type SafeImageProps = Omit<ComponentProps<typeof Image>, "ref" | "onError"> & {
  /** Qué mostrar si la foto no carga (p. ej. 404 del CDN). `null` = no mostrar nada. */
  fallback?: ReactNode;
  onBroken?: () => void;
};

const Placeholder = () => (
  <span className="img-ph" aria-hidden="true">
    <svg viewBox="0 0 48 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
      <circle cx="12" cy="13" r="8" /><circle cx="36" cy="13" r="8" /><path d="M20 12c2.5-2 5.5-2 8 0M4 11 1 7M44 11l3-4" />
    </svg>
  </span>
);

/**
 * next/image que no deja el ícono de imagen rota: si la URL falla (también si falló antes de hidratar)
 * muestra un placeholder de marca o nada.
 */
export function SafeImage({ fallback = <Placeholder />, onBroken, alt, ...rest }: SafeImageProps) {
  const [broken, setBroken] = useState(false);
  const fail = () => { if (!broken) { setBroken(true); onBroken?.(); } };
  if (broken) return <>{fallback}</>;
  return (
    <Image
      {...rest}
      alt={alt}
      onError={fail}
      ref={(el) => { if (el?.complete && el.naturalWidth === 0 && el.currentSrc) fail(); }}
    />
  );
}
