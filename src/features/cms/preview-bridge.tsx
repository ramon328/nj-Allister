"use client";
import { useEffect, useLayoutEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PREVIEW_SOURCE, isEditorMessage, type EditorMessage, type PreviewGroup, type PreviewMessage, type PreviewOp, type PreviewTarget, type SectionAction } from "./preview-protocol";

/* Puente de la vista previa: solo actúa dentro del iframe del editor (mismo origen).
   - Resalta la sección bajo el mouse y, al hacer clic, avisa al editor cuál elegir.
   - Cada cambio del editor llega como "patch" y se aplica al DOM al tiro (texto, foto, ocultar,
     orden), sin esperar al servidor.
   - Cuando el editor guarda el borrador pide "refresh": se re-renderiza en el servidor (Draft Mode)
     sin recargar la página ni perder el scroll. Uno a la vez; al llegar se re-aplican los cambios
     que el servidor todavía no conocía.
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

/** Alto que tapa el menú fijo de la tienda (barra de anuncios + encabezado pegados arriba). */
function stickyCover(): number {
  const head = document.querySelector("header.top");
  if (!head) return 0;
  const pos = getComputedStyle(head).position;
  return pos === "sticky" || pos === "fixed" ? Math.max(head.getBoundingClientRect().bottom, 0) : 0;
}

function place(box: { el: HTMLDivElement; tag: HTMLSpanElement }, node: Element | null, label: string) {
  const r = node ? rectOf(node) : null;
  if (!r) {
    box.el.style.opacity = "0";
    return;
  }
  // Las secciones no se dibujan bajo el menú fijo: así la etiqueta y los botones siempre se ven.
  const covered = node && !node.closest("header.top, .announce") ? stickyCover() : 0;
  const top = Math.max(r.top, covered);
  const bottom = Math.min(r.bottom, window.innerHeight);
  box.el.style.opacity = bottom > top ? "1" : "0";
  box.el.style.transform = `translate(${r.left}px, ${top}px)`;
  box.el.style.width = `${r.width}px`;
  box.el.style.height = `${Math.max(bottom - top, 0)}px`;
  box.tag.textContent = label;
}

const SCOPE_SELECTOR: Record<PreviewGroup, string> = {
  announcement: ".announce",
  header: "header.top, .menu",
  footer: "footer.footer",
};

function roots(t: PreviewTarget): Element[] {
  return [...document.querySelectorAll(t.kind === "section" ? `[data-cms-section="${CSS.escape(t.id)}"]` : SCOPE_SELECTOR[t.group])];
}

/** Reemplaza los nodos de texto que dicen exactamente `from` (sin contar espacios de los bordes). */
function patchText(scope: PreviewTarget, from: string, to: string) {
  const f = from.trim();
  if (!f) return;
  for (const root of roots(scope)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const v = n.nodeValue ?? "";
      if (v.trim() === f) n.nodeValue = v.replace(f, to.trim());
    }
  }
}

/** Cambia la foto en <img>/<source> (también las URLs del optimizador de Next) y en fondos inline. */
function patchSrc(scope: PreviewTarget, from: string, to: string) {
  if (!from || !to) return;
  const pairs: Array<[string, string]> = [[from, to], [encodeURIComponent(from), encodeURIComponent(to)]];
  const swap = (v: string) => pairs.reduce((acc, [a, b]) => acc.split(a).join(b), v);
  for (const root of roots(scope)) {
    for (const el of root.querySelectorAll("img, source, [style]")) {
      for (const attr of ["src", "srcset", "style"]) {
        const v = el.getAttribute(attr);
        if (v && (v.includes(from) || v.includes(pairs[1][0]))) el.setAttribute(attr, swap(v));
      }
    }
  }
}

/** Oculta al tiro (display:none inline; el envoltorio no tiene style de React). Mostrar solo deshace eso. */
function patchVisible(id: string, visible: boolean) {
  for (const el of roots({ kind: "section", id })) {
    if (!(el instanceof HTMLElement)) continue;
    if (!visible) {
      el.style.display = "none";
      el.dataset.cmsHidden = "1";
    } else if (el.dataset.cmsHidden) {
      el.style.removeProperty("display");
      delete el.dataset.cmsHidden;
    }
  }
}

/** Ordena las secciones dentro de cada contenedor (no las cambia de contenedor: eso lo hace el refresh). */
function patchOrder(ids: string[]) {
  const rank = new Map(ids.map((id, i) => [id, i]));
  const byParent = new Map<Node, HTMLElement[]>();
  for (const el of document.querySelectorAll<HTMLElement>("[data-cms-section]")) {
    const id = el.dataset.cmsSection ?? "";
    if (!el.parentNode || !rank.has(id)) continue;
    byParent.set(el.parentNode, [...(byParent.get(el.parentNode) ?? []), el]);
  }
  for (const [parent, list] of byParent) {
    const sorted = [...list].sort((a, b) => (rank.get(a.dataset.cmsSection ?? "") ?? 0) - (rank.get(b.dataset.cmsSection ?? "") ?? 0));
    if (sorted.every((el, i) => el === list[i])) continue;
    const marks = list.map((el) => parent.insertBefore(document.createComment(""), el));
    sorted.forEach((el, i) => parent.insertBefore(el, marks[i]));
    for (const m of marks) m.remove();
  }
}

function applyOp(op: PreviewOp) {
  if (op.kind === "text") patchText(op.scope, op.from, op.to);
  else if (op.kind === "src") patchSrc(op.scope, op.from, op.to);
  else if (op.kind === "visible") patchVisible(op.id, op.visible);
  else patchOrder(op.ids);
}

type Refresh = Extract<EditorMessage, { type: "refresh" }>;

export function PreviewBridge() {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  /** Cambios aplicados al DOM que el último render del servidor quizá no trae. */
  const log = useRef<Array<{ seq: number; ops: PreviewOp[] }>>([]);
  const inflight = useRef<Refresh | null>(null);
  const queued = useRef<Refresh | null>(null);
  const reposition = useRef<() => void>(() => undefined);

  const refresh = useRef<(m: Refresh) => void>(() => undefined);
  useEffect(() => {
    refresh.current = (m: Refresh) => {
      if (inflight.current) {
        queued.current = m;
        return;
      }
      inflight.current = m;
      startRefresh(() => router.refresh());
    };
  }, [router]);

  // El render nuevo ya está en el DOM (antes de pintar): se corrige el orden y se re-aplican los cambios posteriores.
  useLayoutEffect(() => {
    if (refreshing || !inflight.current) return;
    const done = inflight.current;
    inflight.current = null;
    log.current = log.current.filter((p) => p.seq > done.seq);
    patchOrder(done.order);
    for (const p of log.current) p.ops.forEach(applyOp);
    reposition.current();
    const next = queued.current;
    queued.current = null;
    if (next) refresh.current(next);
  }, [refreshing]);

  useEffect(() => {
    if (window.self === window.top) return;
    const origin = window.location.origin;
    const post = (m: PreviewMessage) => window.parent.postMessage(m, origin);
    document.documentElement.classList.add("cms-embedded");
    const hover = makeBox("cms-hl");
    const picked = makeBox("cms-hl cms-hl--on");
    // Barrita flotante sobre la sección elegida (duplicar, ocultar, eliminar), como en Shopify.
    const bar = document.createElement("div");
    bar.className = "cms-hl__bar";
    const TOOLS: Array<{ action: SectionAction; label: string; path: string }> = [
      { action: "duplicate", label: "Duplicar sección", path: "M8 8h11v11H8zM5 16V5h11" },
      { action: "toggle", label: "Ocultar sección", path: "M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-2.6 3.2M6.6 6.6C4.4 8.1 3 12 3 12s4 6 9 6a8.6 8.6 0 0 0 4.3-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2" },
      { action: "delete", label: "Eliminar sección", path: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" },
    ];
    for (const t of TOOLS) {
      const b = document.createElement("button");
      b.type = "button";
      b.title = t.label;
      b.setAttribute("aria-label", t.label);
      b.dataset.action = t.action;
      if (t.action === "delete") b.className = "is-danger";
      b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${t.path}"/></svg>`;
      bar.append(b);
    }
    picked.el.append(bar);
    const onBar = (e: MouseEvent) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>("button[data-action]");
      if (!btn || selected?.target.kind !== "section") return;
      e.preventDefault();
      e.stopPropagation();
      post({ source: PREVIEW_SOURCE, type: "action", id: selected.target.id, action: btn.dataset.action as SectionAction });
    };
    bar.addEventListener("click", onBar);
    let hovered: { node: Element; label: string } | null = null;
    let selected: { target: PreviewTarget; label: string } | null = null;

    const update = () => {
      place(hover, hovered && hovered.node.isConnected ? hovered.node : null, hovered?.label ?? "");
      place(picked, selected ? nodeFor(selected.target) : null, selected?.label ?? "");
      bar.hidden = selected?.target.kind !== "section";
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
    let driving = false; // clic programado por el editor (ir a una diapositiva): no es una selección
    const onClick = (e: MouseEvent) => {
      if (driving || bar.contains(e.target as Node)) return;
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
      if (e.data.type === "refresh") refresh.current(e.data);
      else if (e.data.type === "block") {
        const root = nodeFor({ kind: "section", id: e.data.id });
        const dot = root?.querySelectorAll<HTMLButtonElement>(".hero__dot")[e.data.index];
        const pause = root?.querySelector<HTMLButtonElement>('.hero__ctl[aria-label="Pausar el carrusel"]');
        driving = true;
        pause?.click(); // que no avance sola mientras se edita
        dot?.click();
        driving = false;
      } else if (e.data.type === "patch") {
        log.current.push({ seq: e.data.seq, ops: e.data.ops });
        e.data.ops.forEach(applyOp);
        update();
      } else {
        const t = e.data.target;
        if (!t) {
          selected = null;
        } else {
          const node = nodeFor(t);
          const label = t.kind === "group" ? GROUP_LABEL[t.group] : (node as HTMLElement | null)?.dataset.cmsLabel ?? "Sección";
          selected = { target: t, label };
          const r = node ? rectOf(node) : null;
          const cover = t.kind === "section" ? stickyCover() : 0;
          if (r && (r.top < cover || r.top > window.innerHeight * 0.6)) window.scrollBy({ top: r.top - cover - 12, behavior: "smooth" });
        }
        update();
      }
    };

    document.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("message", onMessage);
    reposition.current = update;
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
      bar.removeEventListener("click", onBar);
      hover.el.remove();
      picked.el.remove();
      document.documentElement.classList.remove("cms-embedded");
    };
  }, []);
  return null;
}
