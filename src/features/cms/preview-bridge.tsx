"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { PREVIEW_SOURCE, isEditorMessage, type PreviewMessage, type PreviewTarget } from "./preview-protocol";

/* Puente de la vista previa: solo actúa dentro del iframe del editor (mismo origen).
   - Resalta la sección bajo el mouse y, al hacer clic, avisa al editor cuál elegir.
   - Cuando el editor guarda un borrador pide "refresh": se re-renderiza en el servidor
     (Draft Mode) sin recargar la página ni perder el scroll.
   Fuera del iframe (pestaña normal de vista previa) no hace nada. */

const GROUP_LABEL = { announcement: "Barra de anuncios", header: "Encabezado", footer: "Pie de página" } as const;

function locate(el: Element | null): { target: PreviewTarget; node: Element; label: string } | null {
  if (!el) return null;
  const section = el.closest<HTMLElement>("[data-cms-section]");
  if (section?.dataset.cmsSection) return { target: { kind: "section", id: section.dataset.cmsSection }, node: section, label: section.dataset.cmsLabel ?? "Sección" };
  const announce = el.closest(".announce");
  if (announce) return { target: { kind: "group", group: "announcement" }, node: announce, label: GROUP_LABEL.announcement };
  const header = el.closest("header.top, .menu");
  if (header) return { target: { kind: "group", group: "header" }, node: document.querySelector(".nav") ?? header, label: GROUP_LABEL.header };
  const footer = el.closest("footer.footer");
  if (footer) return { target: { kind: "group", group: "footer" }, node: footer, label: GROUP_LABEL.footer };
  return null;
}

function nodeFor(t: PreviewTarget): Element | null {
  if (t.kind === "section") return document.querySelector(`[data-cms-section="${CSS.escape(t.id)}"]`);
  if (t.group === "announcement") return document.querySelector(".announce");
  if (t.group === "header") return document.querySelector(".nav");
  return document.querySelector("footer.footer");
}

/** Caja de un nodo; los envoltorios con display:contents no tienen caja propia: se une la de sus hijos. */
function rectOf(node: Element): DOMRect | null {
  if (getComputedStyle(node).display !== "contents") return node.getBoundingClientRect();
  const rects = [...node.children].map((c) => rectOf(c)).filter((r): r is DOMRect => Boolean(r && (r.width || r.height)));
  if (!rects.length) return null;
  const top = Math.min(...rects.map((r) => r.top));
  const left = Math.min(...rects.map((r) => r.left));
  return new DOMRect(left, top, Math.max(...rects.map((r) => r.right)) - left, Math.max(...rects.map((r) => r.bottom)) - top);
}

function makeBox(className: string): { el: HTMLDivElement; tag: HTMLSpanElement } {
  const el = document.createElement("div");
  el.className = className;
  el.setAttribute("aria-hidden", "true");
  const tag = document.createElement("span");
  el.append(tag);
  document.body.append(el);
  return { el, tag };
}

function place(box: { el: HTMLDivElement; tag: HTMLSpanElement }, node: Element | null, label: string) {
  const r = node ? rectOf(node) : null;
  if (!r) {
    box.el.style.opacity = "0";
    return;
  }
  const top = Math.max(r.top, 0);
  const bottom = Math.min(r.bottom, window.innerHeight);
  box.el.style.opacity = bottom > top ? "1" : "0";
  box.el.style.transform = `translate(${r.left}px, ${top}px)`;
  box.el.style.width = `${r.width}px`;
  box.el.style.height = `${Math.max(bottom - top, 0)}px`;
  box.tag.textContent = label;
}

export function PreviewBridge() {
  const router = useRouter();
  useEffect(() => {
    if (window.self === window.top) return;
    const origin = window.location.origin;
    const post = (m: PreviewMessage) => window.parent.postMessage(m, origin);
    document.documentElement.classList.add("cms-embedded");
    const hover = makeBox("cms-hl");
    const picked = makeBox("cms-hl cms-hl--on");
    let hovered: { node: Element; label: string } | null = null;
    let selected: { target: PreviewTarget; label: string } | null = null;

    const update = () => {
      place(hover, hovered && hovered.node.isConnected ? hovered.node : null, hovered?.label ?? "");
      place(picked, selected ? nodeFor(selected.target) : null, selected?.label ?? "");
    };
    const onMove = (e: MouseEvent) => {
      const hit = locate(e.target as Element);
      hovered = hit ? { node: hit.node, label: hit.label } : null;
      update();
    };
    const onLeave = () => {
      hovered = null;
      update();
    };
    const onClick = (e: MouseEvent) => {
      const hit = locate(e.target as Element);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      selected = { target: hit.target, label: hit.label };
      update();
      post({ source: PREVIEW_SOURCE, type: "select", target: hit.target });
    };
    const onSubmit = (e: SubmitEvent) => e.preventDefault();
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== window.parent || !isEditorMessage(e.data)) return;
      if (e.data.type === "refresh") router.refresh();
      else {
        const t = e.data.target;
        if (!t) {
          selected = null;
        } else {
          const node = nodeFor(t);
          const label = t.kind === "group" ? GROUP_LABEL[t.group] : (node as HTMLElement | null)?.dataset.cmsLabel ?? "Sección";
          selected = { target: t, label };
          const r = node ? rectOf(node) : null;
          if (r && (r.top < 0 || r.top > window.innerHeight * 0.6)) window.scrollBy({ top: r.top - 80, behavior: "smooth" });
        }
        update();
      }
    };

    document.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("message", onMessage);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    // El contenido cambia con cada refresh: se reubican las cajas sin observar todo el DOM.
    const tick = window.setInterval(update, 400);
    post({ source: PREVIEW_SOURCE, type: "ready", path: window.location.pathname + window.location.search });
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseleave", onLeave);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.clearInterval(tick);
      hover.el.remove();
      picked.el.remove();
      document.documentElement.classList.remove("cms-embedded");
    };
  }, [router]);
  return null;
}
