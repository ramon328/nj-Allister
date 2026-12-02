"use client";
import { useState } from "react";
import { SafeImage } from "./safe-image";

export function Gallery({ images, name }: { images: string[]; name: string }) {
  const [i, setI] = useState(0);
  // Fotos del CDN que fallan (404) se sacan de la galería en vez de mostrar un ícono roto.
  const [broken, setBroken] = useState<string[]>([]);
  const markBroken = (src: string) => setBroken((b) => (b.includes(src) ? b : [...b, src]));
  const ok = images.filter((src) => !broken.includes(src));
  if (ok.length === 0) return <div className="gallery"><div className="gallery__main gallery__ph"><span className="img-ph" aria-hidden="true" /></div></div>;
  const current = ok[Math.min(i, ok.length - 1)];
  return (
    <div className="gallery">
      <figure className="gallery__main" data-cursor="Zoom">
        <SafeImage key={current} src={current} alt={`${name}, vista ${ok.indexOf(current) + 1}`} width={1200} height={1200} sizes="(max-width: 900px) 100vw, 55vw" priority className="gallery__img" fallback={null} onBroken={() => markBroken(current)} />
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
