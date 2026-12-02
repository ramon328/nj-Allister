import { formatCLP } from "@/lib/format";

/** Cuánto falta para el envío gratis, con barra de avance (carro y checkout). */
export function FreeShippingHint({ missing, min }: { missing: number; min: number }) {
  const pct = min > 0 ? Math.max(0, Math.min(100, Math.round(((min - missing) / min) * 100))) : 100;
  return (
    <div className="freeship">
      <p>Te faltan <strong>{formatCLP(missing)}</strong> para el envío gratis.</p>
      <span className="freeship__bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
    </div>
  );
}
