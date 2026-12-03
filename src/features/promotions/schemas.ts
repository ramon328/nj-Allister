import { z } from "zod";

export const PROMOTION_TYPE_LABEL = { buy_x_get_y: "Lleva X, paga menos (2x1, 3x2…)", percent_collection: "% de descuento automático" } as const;
export const PROMOTION_SCOPE_LABEL = { all: "Toda la tienda", collections: "Colecciones", kinds: "Tipos de producto" } as const;

const TZ = "America/Santiago";

/** Desfase de Chile (p. ej. "-03:00") en un instante dado (cambia con el horario de verano). */
function chileOffset(at: Date): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT-03:00";
  const m = part.match(/GMT([+-]\d{2}):?(\d{2})?/);
  return m ? `${m[1]}:${m[2] ?? "00"}` : "-03:00";
}

/** "2026-12-23T23:59" (hora de Chile, input datetime-local) → ISO con el desfase correcto. */
export function chileLocalToIso(local: string): string | null {
  const m = local.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const naive = `${m[1]}T${m[2]}:${m[3] ?? "00"}`;
  const guess = new Date(`${naive}Z`);
  if (Number.isNaN(guess.getTime())) return null;
  return new Date(`${naive}${chileOffset(guess)}`).toISOString();
}

/** ISO → "2026-12-23T23:59" en hora de Chile (valor por defecto de datetime-local). */
export function isoToChileLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const s = d.toLocaleString("sv-SE", { timeZone: TZ, hour12: false }).replace(" ", "T");
  // Conserva los segundos solo si importan (p. ej. 23:59:59), para no correr el término.
  return s.endsWith(":00") ? s.slice(0, 16) : s.slice(0, 19);
}

const localDate = (required: boolean) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v || !v.trim()) {
        if (required) ctx.addIssue({ code: "custom", message: "Indica la fecha y hora." });
        return null;
      }
      const iso = chileLocalToIso(v);
      if (!iso) ctx.addIssue({ code: "custom", message: "Fecha inválida." });
      return iso;
    });

const intField = (min: number, max: number, def: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.coerce.number().int().min(min).max(max).optional()).transform((v) => v ?? def);

/**
 * Formulario de /admin/descuentos → Promociones automáticas (y el asistente, vía FormData).
 * collection_ids y kinds llegan como listas (formData.getAll).
 */
export const promotionSchema = z
  .object({
    id: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
    name: z.string().trim().min(2, "Ponle un nombre (mín. 2 letras).").max(80),
    label: z.string().trim().min(1, "Etiqueta visible, p. ej. 2x1.").max(40),
    type: z.enum(["buy_x_get_y", "percent_collection"]),
    buy_qty: intField(2, 10, 2),
    free_qty: intField(1, 9, 1),
    percent: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.coerce.number().int().min(1).max(90).optional()).transform((v) => v ?? null),
    starts_at: localDate(true),
    ends_at: localDate(false),
    applies_to: z.enum(["all", "collections", "kinds"]),
    collection_ids: z.array(z.string().uuid()).max(50).default([]),
    kinds: z.array(z.enum(["sol", "optico", "lectura"])).max(3).default([]),
    combinable_with_codes: z.string().optional().transform((v) => v === "on"),
    priority: intField(-100, 100, 0),
    active: z.string().optional().transform((v) => v === "on"),
  })
  .superRefine((d, ctx) => {
    if (d.type === "buy_x_get_y" && d.free_qty >= d.buy_qty) ctx.addIssue({ code: "custom", path: ["free_qty"], message: "Las unidades gratis deben ser menos que las que se llevan." });
    if (d.type === "percent_collection" && d.percent === null) ctx.addIssue({ code: "custom", path: ["percent"], message: "Indica el % de descuento." });
    if (d.applies_to === "collections" && d.collection_ids.length === 0) ctx.addIssue({ code: "custom", path: ["collection_ids"], message: "Elige al menos una colección." });
    if (d.applies_to === "kinds" && d.kinds.length === 0) ctx.addIssue({ code: "custom", path: ["kinds"], message: "Elige al menos un tipo." });
    if (d.starts_at && d.ends_at && Date.parse(d.ends_at) <= Date.parse(d.starts_at)) ctx.addIssue({ code: "custom", path: ["ends_at"], message: "Debe terminar después de empezar." });
  })
  .transform((d) => ({
    ...d,
    starts_at: d.starts_at as string,
    collection_ids: d.applies_to === "collections" ? d.collection_ids : [],
    kinds: d.applies_to === "kinds" ? d.kinds : [],
    percent: d.type === "percent_collection" ? d.percent : null,
  }));
export type PromotionInput = z.output<typeof promotionSchema>;

/** FormData → objeto para el schema (las listas con getAll). */
export function promotionFormValues(fd: FormData): Record<string, unknown> {
  const o: Record<string, unknown> = Object.fromEntries(fd);
  o.collection_ids = fd.getAll("collection_ids").map(String);
  o.kinds = fd.getAll("kinds").map(String);
  return o;
}
