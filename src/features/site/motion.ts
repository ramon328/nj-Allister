import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(ScrollTrigger, SplitText);
gsap.defaults({ ease: "expo.out", duration: 0.8 });

export { gsap, ScrollTrigger, SplitText };

export const EASE = "expo.out";
/** Sin movimiento si el usuario lo pide o dentro de la vista previa del editor (iframe): ahí el
    contenido se refresca en vivo y SplitText/GSAP no deben tocar nodos que React reemplaza. */
export const reduced = () =>
  typeof window !== "undefined" && (window.matchMedia("(prefers-reduced-motion: reduce)").matches || window.self !== window.top);

/* ------------------------------------------------------------------------
   Scroll nativo del navegador (sin smooth-scroll JS): se siente normal y rápido.
   ------------------------------------------------------------------------ */
export function lockScroll(lock: boolean) {
  document.body.classList.toggle("is-locked", lock);
}

/* ------------------------------------------------------------------------
   Efectos declarativos (fade-ins cortos, nada que mueva elementos clicables al hacer scroll):
     data-split            las líneas del título suben desde una máscara
     data-reveal           el bloque aparece con un fade corto
     data-reveal-group     los hijos aparecen escalonados
     data-delay="0.2"      retraso opcional (segundos)
   Lo que ya está en pantalla al iniciar NO se anima: así no hay parpadeo (visible → oculto →
   fade-in) cuando los efectos arrancan después de document.fonts.ready.
   ------------------------------------------------------------------------ */
export function initScrollEffects(root: HTMLElement) {
  if (reduced()) return () => {};

  const splits: SplitText[] = [];
  const fold = window.innerHeight;
  const below = (el: Element) => el.getBoundingClientRect().top > fold;
  const ctx = gsap.context(() => {
    const delayOf = (el: Element) => Number((el as HTMLElement).dataset.delay ?? 0);
    const once = (el: Element, start = "top 90%") => ({ trigger: el, start, once: true });

    root.querySelectorAll<HTMLElement>("[data-split]").forEach((el) => {
      if (!below(el)) return;
      const split = new SplitText(el, { type: "lines", mask: "lines", linesClass: "sl" });
      splits.push(split);
      gsap.from(split.lines, { yPercent: 110, duration: 0.7, stagger: 0.05, delay: delayOf(el), scrollTrigger: once(el) });
    });

    root.querySelectorAll<HTMLElement>("[data-reveal]").forEach((el) => {
      if (!below(el)) return;
      gsap.from(el, { opacity: 0, y: 12, duration: 0.5, delay: delayOf(el), scrollTrigger: once(el) });
    });

    root.querySelectorAll<HTMLElement>("[data-reveal-group]").forEach((el) => {
      if (!below(el)) return;
      gsap.from(el.children, { opacity: 0, duration: 0.5, stagger: 0.04, delay: delayOf(el), scrollTrigger: once(el) });
    });
  }, root);

  return () => {
    ctx.revert();
    splits.forEach((s) => s.revert());
  };
}
