"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Acciones para pasar la tarjeta a otra persona desde el teléfono:
 * compartir con la hoja nativa de iOS/Android y mostrar el QR a pantalla
 * completa (fondo blanco) para que lo lea la cámara del otro teléfono.
 */
export function ShareCard({ url, qr }: { url: string; qr: string }) {
  const [qrOpen, setQrOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const share = useCallback(async () => {
    const data = { title: "Allister Eyewear", text: "Tarjeta de Allister Eyewear", url };
    try {
      if (navigator.share) {
        await navigator.share(data);
        return;
      }
      await navigator.clipboard.writeText(url);
      setFlash("Enlace copiado.");
    } catch {
      // Cancelar la hoja de compartir también cae acá: no es un error que mostrar.
    }
  }, [url]);

  useEffect(() => {
    if (!qrOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setQrOpen(false); };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [qrOpen]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(t);
  }, [flash]);

  return (
    <>
      <button type="button" className="btn btn--ghost" onClick={share}>
        Compartir
        <span className="btn__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 15V4m0 0L8 8m4-4 4 4M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5" /></svg>
        </span>
      </button>
      <button type="button" className="btn btn--ghost" onClick={() => setQrOpen(true)}>
        Mostrar QR
        <span className="btn__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h3m3 0v3m0 3h-6v-3" /></svg>
        </span>
      </button>

      {flash ? <p className="dcard__flash" role="status">{flash}</p> : null}

      {qrOpen ? (
        <div className="qrshow" role="dialog" aria-modal="true" aria-label="QR de la tarjeta" onClick={() => setQrOpen(false)}>
          <div className="qrshow__panel" onClick={(e) => e.stopPropagation()}>
            {/* QR generado como data URL: no pasa por el optimizador de next/image. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt={`Código QR hacia ${url}`} width={320} height={320} />
            <p className="qrshow__url">{url.replace(/^https?:\/\//, "")}</p>
            <p className="qrshow__hint">Apunta la cámara del otro teléfono. Sube el brillo para que lea más rápido.</p>
            <button type="button" className="btn btn--dark" onClick={() => setQrOpen(false)}>Cerrar</button>
          </div>
        </div>
      ) : null}
    </>
  );
}
