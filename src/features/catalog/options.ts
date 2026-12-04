import { z } from "zod";
import type { ProductOption } from "@/lib/supabase/database.types";

/**
 * Opciones de producto (migración 0010): lo que el cliente elige antes de comprar, p. ej.
 * "Aumento": Neutros, +0.50 … +3.00. Mismas reglas que public.product_options_ok(); la
 * validación final (valor existente, obligatorias y recargo) la hace create_guest_order.
 */

export const optionValueSchema = z.object({
  label: z.string().trim().min(1, "Escribe el valor.").max(40),
  hint: z.string().trim().max(60).nullish().transform((v) => (v ? v : undefined)),
  price_delta_clp: z.coerce.number().int("Recargo en pesos enteros.").min(0, "El recargo no puede ser negativo.").max(999_999).optional().default(0),
});

export const productOptionSchema = z
  .object({
    name: z.string().trim().min(1, "Escribe el nombre de la opción.").max(40),
    required: z.boolean().optional().default(true),
    help: z.string().trim().max(400).nullish().transform((v) => (v ? v : undefined)),
    values: z.array(optionValueSchema).min(1, "Agrega al menos un valor.").max(30),
  })
  .refine((o) => new Set(o.values.map((v) => v.label)).size === o.values.length, { message: "Hay valores repetidos.", path: ["values"] });

export const productOptionsSchema = z
  .array(productOptionSchema)
  .max(3, "Máximo 3 opciones por producto.")
  .refine((a) => new Set(a.map((o) => o.name)).size === a.length, { message: "Hay opciones con el mismo nombre." });

/** Lo que el cliente eligió (viaja en el carro y al RPC). */
export const selectedOptionSchema = z.object({ name: z.string().trim().min(1).max(40), value: z.string().trim().min(1).max(40) });
export type SelectedOption = z.infer<typeof selectedOptionSchema>;
export const selectedOptionsSchema = z
  .array(selectedOptionSchema)
  .max(3)
  .refine((a) => new Set(a.map((o) => o.name)).size === a.length, "Opción repetida");

export const INSTRUCTIONS_MAX = 300;

export type Resolution =
  | { ok: true; delta: number; selected: SelectedOption[] }
  | { ok: false; reason: "missing" | "invalid"; option: string };

/** Valida lo elegido contra las opciones del producto y suma el recargo. Espejo del RPC. */
export function resolveSelection(defs: ProductOption[], picked: Record<string, string | undefined>): Resolution {
  for (const name of Object.keys(picked)) {
    if (picked[name] !== undefined && !defs.some((d) => d.name === name)) return { ok: false, reason: "invalid", option: name };
  }
  let delta = 0;
  const selected: SelectedOption[] = [];
  for (const d of defs) {
    const value = picked[d.name];
    if (value === undefined) {
      if (d.required !== false) return { ok: false, reason: "missing", option: d.name };
      continue;
    }
    const v = d.values.find((x) => x.label === value);
    if (!v) return { ok: false, reason: "invalid", option: d.name };
    delta += v.price_delta_clp ?? 0;
    selected.push({ name: d.name, value: v.label });
  }
  return { ok: true, delta, selected };
}

/** "Aumento: +1.50" (mismo formato que order_items.variant_label). */
export const optionsLabel = (sel: ReadonlyArray<{ name: string; value: string }> | null | undefined) => (sel ?? []).map((o) => `${o.name}: ${o.value}`).join(" · ");

/** Texto de "Características de los Cristales": líneas con "•" o "-" son viñetas. */
export function lensInfoParts(text: string | null | undefined): { lead: string[]; bullets: string[] } {
  const lines = (text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const isBullet = (l: string) => /^[•·\-–*]\s*/.test(l);
  return { lead: lines.filter((l) => !isBullet(l)), bullets: lines.filter(isBullet).map((l) => l.replace(/^[•·\-–*]\s*/, "")) };
}
