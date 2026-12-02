"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

// jsQR (~250 KB) se baja recién al abrir la cámara, no con la página.
type Decode = typeof import("jsqr").default;

/**
 * Recolector de proveedores QR: abre la cámara, lee el QR y guarda su
 * contenido (URL) en localStorage del teléfono. Sin backend.
 */
const KEY = "allister.qr-proveedores";

type Entry = { url: string; at: string };

function parse(raw: string | null): Entry[] {
  try {
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as Entry[]).filter((e) => typeof e?.url === "string") : [];
  } catch {
    return [];
  }
}

function load(): Entry[] {
  return parse(readRaw());
}

// localStorage como store externo: el servidor (y la hidratación) ven null → lista vacía.
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
function readRaw(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function isUrl(s: string) {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function QrCollector() {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const entries = useMemo(() => parse(raw), [raw]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);

  const persist = useCallback((next: Entry[]) => {
    localStorage.setItem(KEY, JSON.stringify(next));
    listeners.forEach((l) => l());
  }, []);

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setScanning(false);
  }, []);

  const add = useCallback((url: string) => {
    const now = new Date().toISOString();
    const current = load();
    const next = [{ url, at: now }, ...current.filter((e) => e.url !== url)];
    persist(next);
    setFlash(current.some((e) => e.url === url) ? "Ya estaba guardado. Movido al inicio." : "QR guardado.");
    if (navigator.vibrate) navigator.vibrate(80);
  }, [persist]);

  const start = useCallback(async () => {
    setError(null);
    setFlash(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Este navegador no permite usar la cámara. Prueba con Safari o Chrome.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      streamRef.current = stream;
      setScanning(true);
    } catch {
      setError("No se pudo abrir la cámara. Revisa el permiso en el navegador.");
    }
  }, []);

  // Con el stream listo y el <video> montado, loop de lectura por frames.
  useEffect(() => {
    if (!scanning) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    video.play().catch(() => {});
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let done = false;
    let jsQR: Decode | null = null;
    import("jsqr").then((m) => { jsQR = m.default; }).catch(() => setError("No se pudo cargar el lector de QR. Recarga la página."));
    const tick = () => {
      if (done) return;
      if (video.readyState >= 2 && ctx && jsQR) {
        const w = video.videoWidth, h = video.videoHeight;
        if (w && h) {
          canvas.width = w;
          canvas.height = h;
          ctx.drawImage(video, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          const code = jsQR(img.data, w, h, { inversionAttempts: "dontInvert" });
          const text = code?.data.trim();
          if (text) {
            done = true;
            add(text);
            stop();
            return;
          }
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { done = true; cancelAnimationFrame(rafRef.current); };
  }, [scanning, add, stop]);

  useEffect(() => () => { streamRef.current?.getTracks().forEach((t) => t.stop()); }, []);

  const remove = (url: string) => persist(entries.filter((e) => e.url !== url));
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setFlash("Copiado."); } catch { setFlash("No se pudo copiar."); }
  };

  return (
    <section className="qrc" aria-labelledby="qrc-title">
      <div className="qrc__head">
        <p className="eyebrow"><span className="eyebrow__dot" />Proveedores</p>
        <h2 id="qrc-title" className="qrc__title">Recolector de proveedores QR</h2>
        <p className="qrc__sub">Escanea el QR de un proveedor y su enlace queda guardado en este teléfono.</p>
      </div>

      {scanning ? (
        <div className="qrc__cam">
          <video ref={videoRef} playsInline muted autoPlay />
          <div className="qrc__frame" aria-hidden="true" />
          <button type="button" className="btn btn--light qrc__cancel" onClick={stop}>Cancelar</button>
        </div>
      ) : (
        <button type="button" className="btn btn--dark" onClick={start}>
          Escanear QR
          <span className="btn__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16" /></svg>
          </span>
        </button>
      )}

      {error ? <p className="qrc__msg qrc__msg--err" role="alert">{error}</p> : null}
      {flash ? <p className="qrc__msg" role="status">{flash}</p> : null}

      <div className="qrc__list">
        <div className="qrc__listhead">
          <span>Guardados</span>
          <span>{entries.length}</span>
        </div>
        {entries.length === 0 ? (
          <p className="qrc__empty">Todavía no hay proveedores. Escanea el primer QR.</p>
        ) : (
          <ul>
            {entries.map((e) => (
              <li key={e.url} className="qrc__item">
                <div className="qrc__itemmain">
                  {isUrl(e.url) ? (
                    <a href={e.url} target="_blank" rel="noopener noreferrer">{e.url}</a>
                  ) : (
                    <span>{e.url}</span>
                  )}
                  <time dateTime={e.at}>{new Date(e.at).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" })}</time>
                </div>
                <div className="qrc__itemactions">
                  <button type="button" onClick={() => copy(e.url)}>Copiar</button>
                  <button type="button" onClick={() => remove(e.url)}>Borrar</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
