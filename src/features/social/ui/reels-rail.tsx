"use client";
import { useEffect, useRef, useState } from "react";
import type { Reel } from "../shared";
import { ReelVideo } from "./reel-video";
import { MiniProduct, ReelModal } from "./reel-modal";
import { trackReel } from "./reel-client";
import s from "./reels.module.css";

/**
 * Carrusel horizontal de reels 9:16 con su producto. Se reproduce UNO a la vez (el más visible, o el que
 * tiene el mouse encima) para no gastar datos ni batería. Al tocar el video se abre con sonido y compra.
 */
export function ReelsRail({ reels }: { reels: Reel[] }) {
  const listRef = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [open, setOpen] = useState<Reel | null>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const ratios = new Map<string, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) ratios.set((e.target as HTMLElement).dataset.reel ?? "", e.intersectionRatio);
        let best: string | null = null;
        let bestR = 0.6;
        for (const r of reels) {
          const v = ratios.get(r.id) ?? 0;
          if (v > bestR) {
            best = r.id;
            bestR = v;
          }
        }
        setActive(best);
      },
      { threshold: [0, 0.6, 0.8, 1] },
    );
    list.querySelectorAll<HTMLElement>("[data-reel]").forEach((el) => io.observe(el));
    const onScroll = () => setEdges({ start: list.scrollLeft < 8, end: list.scrollLeft + list.clientWidth >= list.scrollWidth - 8 });
    onScroll();
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      io.disconnect();
      list.removeEventListener("scroll", onScroll);
    };
  }, [reels]);

  const playing = hover ?? active;
  const scrollBy = (dir: 1 | -1) => {
    const list = listRef.current;
    if (!list) return;
    const card = list.querySelector<HTMLElement>("[data-reel]");
    list.scrollBy({ left: dir * ((card?.offsetWidth ?? 280) + 16) * 2, behavior: "smooth" });
  };

  return (
    <div className={s.rail}>
      <ul ref={listRef} className={s.railList} aria-label="Reels con sus lentes">
        {reels.map((r) => {
          const main = r.products[0];
          const label = `Reel de ${main?.name ?? "Allister"}`;
          return (
            <li key={r.id} className={s.card} data-reel={r.id} onMouseEnter={() => setHover(r.id)} onMouseLeave={() => setHover(null)} data-testid="reel-card">
              <button
                type="button"
                className={s.cardMedia}
                onClick={() => {
                  setOpen(r);
                  trackReel(r.id, "click");
                }}
                onFocus={() => setHover(r.id)}
                onBlur={() => setHover(null)}
                aria-label={`Ver ${label.toLowerCase()} con sonido`}
              >
                <ReelVideo src={r.video} poster={r.poster} label={label} active={playing === r.id} />
                {r.views ? (
                  <span className={s.viewsChip}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" /></svg>
                    {r.views}
                  </span>
                ) : null}
                {r.famous ? <span className={s.fameChip}>El más visto</span> : null}
              </button>
              {main ? <MiniProduct p={main} post={r.id} compact /> : null}
            </li>
          );
        })}
      </ul>
      {reels.length > 2 ? (
        <div className={s.railNav}>
          <button type="button" onClick={() => scrollBy(-1)} disabled={edges.start} aria-label="Reels anteriores">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          </button>
          <button type="button" onClick={() => scrollBy(1)} disabled={edges.end} aria-label="Más reels">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        </div>
      ) : null}
      {open ? <ReelModal reel={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
