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

type PictureProps = Omit<SiteImgProps, "style"> & {
  /** Foto para celular (≤ 768 px). Vacía = la de escritorio con su punto focal. */
  mobileSrc?: string;
  /** Puntos focales ("60% 40%"); el de celular cae al de escritorio. */
  focal?: string;
  mobileFocal?: string;
  /** `sizes` en celular (por defecto el mismo). */
  mobileSizes?: string;
  mobileWidth?: number;
  mobileHeight?: number;
};

/**
 * <picture> con recorte propio para celular: el navegador baja solo una de las dos fotos.
 * Mismo <img> plano que SiteImg (CSS y GSAP iguales); los focales van en variables CSS
 * (--focal / --focal-m) para que el recorte de celular tenga el suyo.
 */
export function SitePicture({ src, mobileSrc, alt, sizes, mobileSizes, width = 2000, height = 2000, mobileWidth = 1200, mobileHeight = 1600, eager = false, className, focal, mobileFocal }: PictureProps) {
  const common = { alt, quality: 75, loading: eager ? ("eager" as const) : ("lazy" as const), fetchPriority: eager ? ("high" as const) : undefined };
  const desk = getImageProps({ ...common, src, sizes, width, height, className }).props;
  const mob = mobileSrc ? getImageProps({ ...common, src: mobileSrc, sizes: mobileSizes ?? sizes, width: mobileWidth, height: mobileHeight }).props : null;
  const vars = { "--focal": focal || undefined, "--focal-m": (mobileSrc ? mobileFocal : mobileFocal || focal) || undefined } as CSSProperties;
  return (
    <picture style={{ display: "contents" }}>
      {mob ? <source media="(max-width: 768px)" srcSet={mob.srcSet} sizes={mob.sizes} width={mobileWidth} height={mobileHeight} /> : null}
      <img {...desk} alt={alt} className={[focal || mobileFocal ? "has-focal" : "", className].filter(Boolean).join(" ") || undefined} style={{ ...desk.style, ...vars }} />
    </picture>
  );
}
