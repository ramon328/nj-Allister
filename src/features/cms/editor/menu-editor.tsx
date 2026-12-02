"use client";
import { useRef, useState } from "react";
import { cn } from "@/lib/format";
import type { MenuData, MenuItem, MenuKey } from "../schemas";
import { HrefPicker } from "../ui/link-picker";
import type { Errors } from "../ui/fields";

/* Navegación estilo Shopify: lista con arrastre, nombre editable en línea, destino con el
   selector de enlaces y "Agregar elemento" que busca colecciones, productos y páginas. */

export function MenuEditor({ menuKey, value, onChange, errors }: { menuKey: MenuKey; value: MenuData; onChange: (v: MenuData) => void; errors: Errors }) {
  const drag = useRef<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const items = value.items;
  const isFooter = menuKey.startsWith("footer");
  const canHighlight = menuKey === "header" || menuKey === "mobile";
  const set = (i: number, patch: Partial<MenuItem>) => onChange({ ...value, items: items.map((it, k) => (k === i ? { ...it, ...patch } : it)) });
  const moveTo = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    onChange({ ...value, items: next });
  };

  return (
    <div className="tmenu">
      {isFooter ? (
        <div className={cn("field-group", errors.title && "has-error")}>
          <label className="field-label" htmlFor={`m-${menuKey}-title`}>Título de la columna</label>
          <input id={`m-${menuKey}-title`} className={cn("input", errors.title && "is-invalid")} value={value.title} maxLength={60} onChange={(e) => onChange({ ...value, title: e.target.value })} />
          {errors.title ? <p className="field-msg field-msg--error" role="alert">{errors.title}</p> : null}
        </div>
      ) : null}
      <ol className="tmenu__list" aria-label="Elementos del menú">
        {items.map((it, i) => {
          const err = errors[`items.${i}.label`] ?? errors[`items.${i}.href`];
          return (
            <li
              key={i}
              className={cn("tmenu__item", over === i && "is-over", err && "has-error")}
              onDragOver={(e) => { e.preventDefault(); setOver(i); }}
              onDragLeave={() => setOver((o) => (o === i ? null : o))}
              onDrop={(e) => { e.preventDefault(); setOver(null); if (drag.current !== null) moveTo(drag.current, i); drag.current = null; }}
              data-testid="menu-item"
            >
              <span className="tgrip" draggable onDragStart={(e) => { drag.current = i; e.dataTransfer.effectAllowed = "move"; }} title="Arrastra para ordenar" aria-hidden="true">
                <svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.4" /><circle cx="15" cy="6" r="1.4" /><circle cx="9" cy="12" r="1.4" /><circle cx="15" cy="12" r="1.4" /><circle cx="9" cy="18" r="1.4" /><circle cx="15" cy="18" r="1.4" /></svg>
              </span>
              <div className="tmenu__main">
                <input aria-label={`Nombre del elemento ${i + 1}`} className={cn("tmenu__name", errors[`items.${i}.label`] && "is-invalid")} value={it.label} placeholder="Nombre visible" maxLength={60} onChange={(e) => set(i, { label: e.target.value })} />
                <HrefPicker id={`m-${menuKey}-${i}`} label={it.label || `Elemento ${i + 1}`} value={it.href} error={errors[`items.${i}.href`]} onChange={(href, name) => set(i, { href, ...(name && !it.label.trim() ? { label: name.slice(0, 40) } : {}) })} />
                {err ? <p className="field-msg field-msg--error" role="alert">{err}</p> : null}
              </div>
              <div className="tmenu__tools">
                {canHighlight ? (
                  <button type="button" className={cn("ticon", it.highlight && "is-on")} aria-pressed={it.highlight} title={it.highlight ? "Destacado en dorado" : "Destacar en dorado"} aria-label={`Destacar ${it.label || "elemento"}`} onClick={() => set(i, { highlight: !it.highlight })}>
                    <svg viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
                  </button>
                ) : null}
                <button type="button" className="ticon" aria-label={`Subir ${it.label || "elemento"}`} title="Subir" disabled={i === 0} onClick={() => moveTo(i, i - 1)}>
                  <svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6" /></svg>
                </button>
                <button type="button" className="ticon ticon--danger" aria-label={`Quitar ${it.label || "elemento"}`} title="Quitar" onClick={() => onChange({ ...value, items: items.filter((_, k) => k !== i) })}>
                  <svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></svg>
                </button>
              </div>
            </li>
          );
        })}
        {items.length === 0 ? <li className="tmenu__empty">Este menú está vacío.</li> : null}
      </ol>
      {items.length < 14 ? (
        <HrefPicker
          id={`m-${menuKey}-add`}
          value=""
          placeholder="+ Agregar elemento"
          advanced={false}
          onChange={(href, name) => { if (href) onChange({ ...value, items: [...items, { label: (name ?? "Nuevo enlace").slice(0, 40), href, highlight: false }] }); }}
        />
      ) : <p className="field-msg">Máximo 14 elementos.</p>}
    </div>
  );
}
