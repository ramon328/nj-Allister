"use client";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/format";

/* Selector de destinos para enlaces (estilo Shopify): busca páginas, colecciones y productos,
   o acepta un enlace externo. El dueño nunca escribe "/coleccion?c=…" a mano; la ruta cruda
   queda escondida en "Avanzado". Sin contexto (fuera del editor) cae a un campo de texto. */

export type LinkGroup = "Páginas" | "Tipos" | "Colecciones" | "Productos";
export type LinkTarget = { href: string; label: string; group: LinkGroup; hint?: string };

export const LinkTargetsContext = createContext<LinkTarget[] | null>(null);

const SINGULAR: Record<LinkGroup, string> = { Páginas: "Página", Tipos: "Catálogo", Colecciones: "Colección", Productos: "Producto" };
const GROUP_ORDER: LinkGroup[] = ["Páginas", "Tipos", "Colecciones", "Productos"];

const norm = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Nombre amable de un destino: "Colección: LUXE", "Enlace externo: instagram.com"… */
export function describeHref(href: string, targets: LinkTarget[] | null): string {
  const h = href.trim();
  if (!h) return "Sin enlace";
  const hit = targets?.find((t) => t.href === h) ?? targets?.find((t) => t.href === h.split("#")[0]);
  if (hit) return `${SINGULAR[hit.group]}: ${hit.label}${h.includes("#") && hit.href !== h ? " (sección)" : ""}`;
  if (h.startsWith("https://")) {
    try {
      return `Enlace externo: ${new URL(h).hostname.replace(/^www\./, "")}`;
    } catch {
      return h;
    }
  }
  if (h.startsWith("mailto:")) return `Correo: ${h.slice(7)}`;
  if (h.startsWith("tel:")) return `Teléfono: ${h.slice(4)}`;
  if (h.startsWith("#")) return `Sección de esta página (${h})`;
  return h;
}

const looksExternal = (q: string) => /^(https:\/\/|www\.)\S+\.\S+/i.test(q.trim());
const toExternal = (q: string) => (q.trim().startsWith("www.") ? `https://${q.trim()}` : q.trim());

/**
 * Botón con el destino actual; al abrirlo, buscador con resultados agrupados.
 * `onChange(href, label)`: `label` es el nombre del destino elegido (para autocompletar el texto).
 */
export function HrefPicker({ id, value, onChange, error, optional = false, label, placeholder, advanced = true }: {
  id: string;
  value: string;
  onChange: (href: string, label?: string) => void;
  error?: string;
  optional?: boolean;
  label?: string;
  /** Texto del botón sin valor (p. ej. "+ Agregar elemento"). */
  placeholder?: string;
  /** Muestra "Avanzado" con la ruta cruda. */
  advanced?: boolean;
}) {
  const targets = useContext(LinkTargetsContext);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const listId = useId();

  const results = useMemo(() => {
    if (!targets) return [];
    const nq = norm(q);
    const hits = nq ? targets.filter((t) => norm(`${t.label} ${t.hint ?? ""} ${SINGULAR[t.group]}`).includes(nq)) : targets.filter((t) => t.group !== "Productos");
    return GROUP_ORDER.flatMap((g) => hits.filter((t) => t.group === g).slice(0, g === "Productos" ? 12 : 30));
  }, [targets, q]);
  const external = looksExternal(q) ? toExternal(q) : null;
  const options: Array<{ href: string; label: string; group: string }> = [...(external ? [{ href: external, label: external, group: "Enlace externo" }] : []), ...results];

  useEffect(() => {
    if (!open) return;
    input.current?.focus({ preventScroll: true });
    pop.current?.scrollIntoView({ block: "nearest" });
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  if (!targets) {
    return <input id={id} className={cn("input", error && "is-invalid")} value={value} placeholder="/coleccion" aria-invalid={Boolean(error)} inputMode="url" autoCapitalize="none" spellCheck={false} onChange={(e) => onChange(e.target.value)} />;
  }

  const pick = (o: { href: string; label: string }) => {
    onChange(o.href, o.label);
    setOpen(false);
    setQ("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (options[active]) pick(options[active]);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
    }
  };

  let lastGroup = "";
  return (
    <div className="lpick" ref={wrap}>
      <button
        type="button"
        id={id}
        className={cn("lpick__btn", error && "is-invalid", !value && "is-empty")}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label ? `${label}: ${describeHref(value, targets)}. Cambiar destino` : undefined}
        onClick={() => { setOpen((v) => !v); setActive(0); }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" /></svg>
        <span>{value ? describeHref(value, targets) : placeholder ?? (optional ? "Sin enlace (opcional)" : "Elegir destino")}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true" className="lpick__chev"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open ? (
        <div className="lpick__pop" ref={pop} role="dialog" aria-label="Elegir destino del enlace">
          <input
            ref={input}
            className="input input--sm"
            placeholder="Busca una colección, producto o página — o pega un enlace https://"
            value={q}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
            onChange={(e) => { setQ(e.target.value); setActive(0); }}
            onKeyDown={onKey}
          />
          <ul className="lpick__list" id={listId} role="listbox">
            {options.map((o, i) => {
              const head = o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              return (
                <li key={`${o.group}-${o.href}`} role="presentation">
                  {head ? <p className="lpick__group" aria-hidden="true">{head}</p> : null}
                  <button type="button" role="option" id={`${listId}-${i}`} aria-selected={i === active} className={cn("lpick__opt", i === active && "is-active", o.href === value && "is-current")} onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
                    <span>{o.label}</span>
                    {o.href === value ? <small>Actual</small> : null}
                  </button>
                </li>
              );
            })}
            {options.length === 0 ? <li className="lpick__empty">Sin resultados. Pega un enlace que empiece con https:// para usar una página externa.</li> : null}
          </ul>
          {optional && value ? <button type="button" className="lpick__clear" onClick={() => pick({ href: "", label: "" })}>Quitar enlace</button> : null}
        </div>
      ) : null}
      {advanced ? (
        <details className="lpick__adv">
          <summary>Avanzado</summary>
          <input aria-label="Ruta del enlace" className="input input--sm" value={value} placeholder="/coleccion?c=…" inputMode="url" autoCapitalize="none" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
        </details>
      ) : null}
    </div>
  );
}
