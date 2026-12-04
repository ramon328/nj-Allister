/* Cálculo de precios para cambios masivos. Puro (sin servidor) para poder probarlo. CLP enteros. */

export const MAX_PRICE_CLP = 9_999_999;

export type PriceOperation = "fijar" | "porcentaje" | "monto";
export type Rounding = "ninguno" | "10" | "100" | "990";
export type CompareMode = "mantener" | "quitar" | "usar_precio_anterior";

/** Redondeo típico de retail chileno: "990" deja el precio terminado en 990 (24.990), hacia el más cercano. */
export function roundClp(value: number, mode: Rounding = "ninguno"): number {
  const v = Math.max(0, Math.round(value));
  if (mode === "10") return Math.round(v / 10) * 10;
  if (mode === "100") return Math.round(v / 100) * 100;
  if (mode === "990") {
    if (v < 990) return v;
    const down = Math.floor((v + 10) / 1000) * 1000 - 10;
    const up = down + 1000;
    return v - down <= up - v ? Math.max(990, down) : up;
  }
  return v;
}

/** Nuevo precio según la operación. `null` si el resultado no es válido (negativo o sobre el máximo). */
export function computePrice(current: number, op: PriceOperation, value: number, rounding: Rounding = "ninguno"): number | null {
  let next: number;
  if (op === "fijar") next = value;
  else if (op === "porcentaje") next = current * (1 + value / 100);
  else next = current + value;
  if (!Number.isFinite(next) || next < 0) return null;
  const rounded = roundClp(next, rounding);
  return rounded > MAX_PRICE_CLP ? null : rounded;
}

/**
 * Precio tachado ("antes") tras el cambio. La base exige que sea mayor al precio o null.
 * - mantener: conserva el actual solo si sigue siendo mayor.
 * - quitar: lo borra.
 * - usar_precio_anterior: muestra como "antes" el mayor entre el tachado actual y el precio actual.
 */
export function computeCompare(oldPrice: number, oldCompare: number | null, newPrice: number, mode: CompareMode = "mantener"): number | null {
  if (mode === "quitar") return null;
  const candidate = mode === "usar_precio_anterior" ? Math.max(oldCompare ?? 0, oldPrice) : oldCompare;
  return candidate !== null && candidate > newPrice ? candidate : null;
}
