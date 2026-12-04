"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import s from "./bulk.module.css";

/** Selección múltiple de una tabla índice. Se limpia sola cuando cambian las filas (filtro/página). */
export function useSelection(ids: string[]) {
  const sig = ids.join(",");
  const [state, setState] = useState<{ sig: string; set: Set<string> }>({ sig, set: new Set() });
  const selected = state.sig === sig ? state.set : new Set<string>();
  const update = (next: Set<string>) => setState({ sig, set: next });
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    update(next);
  };
  const all = ids.length > 0 && selected.size === ids.length;
  const some = selected.size > 0 && !all;
  return {
    selected,
    ids: [...selected],
    count: selected.size,
    all,
    some,
    toggle,
    toggleAll: () => update(all ? new Set() : new Set(ids)),
    clear: () => update(new Set()),
  };
}

export function Check({ checked, indeterminate, onChange, label }: { checked: boolean; indeterminate?: boolean; onChange: () => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate);
  }, [indeterminate]);
  return (
    <label className={s.check} onClick={(e) => e.stopPropagation()}>
      <input ref={ref} type="checkbox" checked={checked} onChange={onChange} aria-label={label} />
    </label>
  );
}

/** Barra de acciones masivas: aparece sobre la tabla al elegir filas (patrón Shopify). */
export function BulkBar({ count, all, some, onToggleAll, noun, children }: { count: number; all: boolean; some: boolean; onToggleAll: () => void; noun: [string, string]; children: ReactNode }) {
  if (!count) return null;
  return (
    <div className={s.bar} role="region" aria-label="Acciones masivas">
      <Check checked={all} indeterminate={some} onChange={onToggleAll} label={all ? "Quitar selección" : "Seleccionar todo"} />
      <span className={s.count}>{count} {count === 1 ? noun[0] : noun[1]} {count === 1 ? "seleccionado" : "seleccionados"}</span>
      <div className={s.actions}>{children}</div>
    </div>
  );
}

export const bulkStyles = s;
