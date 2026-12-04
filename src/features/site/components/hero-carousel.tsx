"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/**
 * Carrusel del hero: las diapositivas llegan ya pintadas desde el servidor (la primera visible sin JS);
 * aquí solo se cambia cuál está activa. Fundido + avance automático que se pausa al pasar el mouse,
 * al enfocar, con la pestaña oculta o con "reducir movimiento" (patrón APG de carrusel).
 */
export function HeroCarousel({ slides, labels, interval = 7000 }: { slides: ReactNode[]; labels: string[]; interval?: number }) {
  const n = slides.length;
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hold, setHold] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  const go = useCallback((i: number) => setActive(((i % n) + n) % n), [n]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches || window.self !== window.top);
    sync();
    mq.addEventListener("change", sync);
    const vis = () => setTabHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", vis);
    return () => {
      mq.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);

  const running = n > 1 && !paused && !hold && !reduced && !tabHidden;
  useEffect(() => {
    if (!running) return;
    const t = window.setTimeout(() => go(active + 1), interval);
    return () => window.clearTimeout(t);
  }, [running, active, interval, go]);

  if (n < 2) return <div className="hero__slide is-active">{slides[0]}</div>;

  return (
    <div
      ref={root}
      className={`hero__track ${running ? "is-running" : ""}`}
      style={{ "--hero-interval": `${interval}ms` } as CSSProperties}
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) setHold(false); }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(active + 1);
        else if (e.key === "ArrowLeft") go(active - 1);
      }}
    >
      {slides.map((s, i) => (
        <div
          key={i}
          className={`hero__slide ${i === active ? "is-active" : ""}`}
          role="group"
          aria-roledescription="diapositiva"
          aria-label={labels[i] ?? `${i + 1} de ${n}`}
          aria-hidden={i !== active}
          inert={i !== active}
        >
          {s}
        </div>
      ))}
      <div className="hero__controls">
        <button type="button" className="hero__ctl" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Reanudar el carrusel" : "Pausar el carrusel"}>
          {paused ? (
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" fill="currentColor" /></svg>
          ) : (
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9M11 3.5v9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          )}
        </button>
        <button type="button" className="hero__ctl" onClick={() => go(active - 1)} aria-label="Diapositiva anterior">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <ol className="hero__dots">
          {labels.map((l, i) => (
            <li key={i}>
              <button type="button" className={`hero__dot ${i === active ? "is-active" : ""}`} onClick={() => go(i)} aria-label={`Ir a: ${l}`} aria-current={i === active ? "true" : undefined}>
                <span />
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="hero__ctl" onClick={() => go(active + 1)} aria-label="Diapositiva siguiente">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
    </div>
  );
}
