import { getImageProps } from "next/image";
import type { CSSProperties } from "react";

type SiteImgProps = {
  src: string;
  alt: string;
  /** Ancho que ocupa en pantalla, para que el navegador baje solo la variante necesaria. */
  sizes: string;
  /** Intrínsecos; el CSS del sitio suele forzar width/height 100% + object-fit, así que solo importan si hay height:auto. */
  width?: number;
  height?: number;
  /** Imagen visible al cargar (hero): sin lazy y con prioridad de red alta. */
  eager?: boolean;
  className?: string;
  style?: CSSProperties;
};

/**
 * <img> plano (mismo DOM, mismo CSS y compatible con las animaciones GSAP) pero servido por
 * el optimizador de Next: AVIF/WebP y la resolución justa según el viewport en vez del JPG de 2000px.
 */
export function SiteImg({ src, alt, sizes, width = 2000, height = 2000, eager = false, className, style }: SiteImgProps) {
  const { props } = getImageProps({
    src,
    alt,
    sizes,
    width,
    height,
    quality: 75,
    className,
    loading: eager ? "eager" : "lazy",
    fetchPriority: eager ? "high" : undefined,
  });
  // <img> intencional: getImageProps ya entrega src/srcSet optimizados; se mantiene el DOM plano por el CSS y GSAP.
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} alt={alt} style={{ ...props.style, ...style }} />;
}

/** URL optimizada (AVIF/WebP, ancho acotado) para imágenes creadas por JS, p. ej. la estela del lookbook. */
export function optimizedSrc(src: string, width: number) {
  return getImageProps({ src, alt: "", width, height: width, quality: 75 }).props.src;
}
