"use client";
import { useState, type PointerEvent } from "react";
import { getImageProps } from "next/image";
import { SafeImage } from "./safe-image";

/** Variante para el zoom: 2048 px a calidad 90 (las fotos de producto están a 2000 px). */
const zoomSrc = (src: string) => getImageProps({ src, alt: "", width: 2048, height: 2048, quality: 90 }).props.src;

export function Gallery({ images, name }: { images: string[]; name: string }) {
  const [i, setI] = useState(0);
  // Fotos del CDN que fallan (404) se sacan de la galería en vez de mostrar un ícono roto.
  const [broken, setBroken] = useState<string[]>([]);
  // Zoom con mouse: punto bajo el puntero en % (null = sin zoom). En táctil no se activa.
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const markBroken = (src: string) => setBroken((b) => (b.includes(src) ? b : [...b, src]));
  const ok = images.filter((src) => !broken.includes(src));
  if (ok.length === 0) return <div className="gallery"><div className="gallery__main gallery__ph"><span className="img-ph" aria-hidden="true" /></div></div>;
  const current = ok[Math.min(i, ok.length - 1)];
  const onMove = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    setZoom({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
  };
  return (
    <div className="gallery">
      <figure className={`gallery__main ${zoom ? "is-zoom" : ""}`} data-cursor="Zoom" onPointerMove={onMove} onPointerLeave={() => setZoom(null)}>
        <SafeImage key={current} src={current} alt={`${name}, vista ${ok.indexOf(current) + 1}`} width={1200} height={1200} sizes="(max-width: 900px) 100vw, 55vw" quality={90} priority className="gallery__img" fallback={null} onBroken={() => markBroken(current)} />
        {zoom ? <span className="gallery__zoom" aria-hidden="true" style={{ backgroundImage: `url("${zoomSrc(current)}")`, backgroundPosition: `${zoom.x}% ${zoom.y}%` }} /> : null}
      </figure>
      {ok.length > 1 ? (
        <div className="gallery__thumbs" role="tablist" aria-label="Fotos">
          {ok.map((src, n) => (
            <button key={src} type="button" role="tab" aria-selected={src === current} aria-label={`Ver foto ${n + 1}`} className={`gallery__thumb ${src === current ? "is-on" : ""}`} onClick={() => setI(n)}>
              <SafeImage src={src} alt="" width={160} height={160} sizes="80px" fallback={null} onBroken={() => markBroken(src)} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
