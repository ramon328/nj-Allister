"use client";
import { useId } from "react";
import type { ProductOption, ProductOptionValue } from "@/lib/supabase/database.types";

const MAX_OPTIONS = 3;
const MAX_VALUES = 30;

/**
 * Editor de opciones al estilo Shopify: nombre, valores (agregar, quitar, reordenar),
 * recargo opcional y ayuda. Controlado: el formulario lo serializa en un input oculto.
 */
export function OptionsEditor({ value, onChange, error }: { value: ProductOption[]; onChange: (next: ProductOption[]) => void; error?: string }) {
  const uid = useId();
  const setOpt = (i: number, patch: Partial<ProductOption>) => onChange(value.map((o, n) => (n === i ? { ...o, ...patch } : o)));
  const setVal = (i: number, j: number, patch: Partial<ProductOptionValue>) => setOpt(i, { values: value[i].values.map((v, n) => (n === j ? { ...v, ...patch } : v)) });
  const moveVal = (i: number, j: number, dir: -1 | 1) => {
    const vals = [...value[i].values];
    const k = j + dir;
    if (k < 0 || k >= vals.length) return;
    [vals[j], vals[k]] = [vals[k], vals[j]];
    setOpt(i, { values: vals });
  };

  return (
    <div className="optedit">
      {value.length === 0 ? <p className="muted">Sin opciones: se vende tal cual. Agrega una (p. ej. “Aumento”) o aplica un preset.</p> : null}
      {value.map((o, i) => (
        <div key={i} className="optedit__opt">
          <div className="optedit__head">
            <label className="optedit__name">
              <span className="field-label">Nombre de la opción</span>
              <input className="input" value={o.name} maxLength={40} onChange={(e) => setOpt(i, { name: e.target.value })} placeholder="Aumento" aria-label={`Nombre de la opción ${i + 1}`} />
            </label>
            <label className="check optedit__req"><input type="checkbox" checked={o.required !== false} onChange={(e) => setOpt(i, { required: e.target.checked })} /> <span>Obligatoria</span></label>
            <button type="button" className="link-underline danger" onClick={() => onChange(value.filter((_, n) => n !== i))}>Quitar opción</button>
          </div>
          <label className="optedit__help">
            <span className="field-label">Ayuda para el cliente (opcional)</span>
            <textarea className="input input--area" rows={2} maxLength={400} value={o.help ?? ""} onChange={(e) => setOpt(i, { help: e.target.value })} placeholder="Neutros = sin aumento. Si usas lentes de lectura, elige tu aumento." />
          </label>
          <table className="optedit__vals">
            <thead><tr><th>Valor</th><th>Detalle (opcional)</th><th className="num">Recargo CLP</th><th><span className="sr-only">Acciones</span></th></tr></thead>
            <tbody>
              {o.values.map((v, j) => (
                <tr key={j}>
                  <td><input className="input input--sm" value={v.label} maxLength={40} onChange={(e) => setVal(i, j, { label: e.target.value })} aria-label={`Valor ${j + 1}`} /></td>
                  <td><input className="input input--sm" value={v.hint ?? ""} maxLength={60} onChange={(e) => setVal(i, j, { hint: e.target.value })} aria-label={`Detalle del valor ${j + 1}`} placeholder="Opcional" /></td>
                  <td className="num"><input className="input input--sm" type="number" min={0} max={999999} step={100} inputMode="numeric" value={v.price_delta_clp ?? 0} onChange={(e) => setVal(i, j, { price_delta_clp: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} aria-label={`Recargo del valor ${v.label || j + 1}`} /></td>
                  <td className="optedit__actions">
                    <button type="button" className="optedit__icon" onClick={() => moveVal(i, j, -1)} disabled={j === 0} aria-label={`Subir ${v.label || "valor"}`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12l5-5 5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
                    <button type="button" className="optedit__icon" onClick={() => moveVal(i, j, 1)} disabled={j === o.values.length - 1} aria-label={`Bajar ${v.label || "valor"}`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
                    <button type="button" className="optedit__icon" onClick={() => setOpt(i, { values: o.values.filter((_, n) => n !== j) })} disabled={o.values.length <= 1} aria-label={`Quitar ${v.label || "valor"}`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="chip chip--sm" disabled={o.values.length >= MAX_VALUES} onClick={() => setOpt(i, { values: [...o.values, { label: "", price_delta_clp: 0 }] })}>+ Agregar valor</button>
        </div>
      ))}
      {value.length < MAX_OPTIONS ? (
        <button type="button" className="chip chip--sm" id={`${uid}-add`} onClick={() => onChange([...value, { name: "", required: true, values: [{ label: "", price_delta_clp: 0 }] }])}>+ Agregar opción</button>
      ) : null}
      {error ? <p className="field-msg field-msg--error" role="alert">{error}</p> : null}
    </div>
  );
}

/** Limpia lo que se envía: sin textos vacíos opcionales. */
export function cleanOptions(opts: ProductOption[]): ProductOption[] {
  return opts.map((o) => ({
    name: o.name.trim(),
    required: o.required !== false,
    ...(o.help?.trim() ? { help: o.help.trim() } : {}),
    values: o.values.map((v) => ({ label: v.label.trim(), ...(v.hint?.trim() ? { hint: v.hint.trim() } : {}), price_delta_clp: v.price_delta_clp ?? 0 })),
  }));
}
