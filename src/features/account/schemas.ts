import { z } from "zod";

/** Resumen de sesión que consume el header (menú de usuario) y los corazones. */
export type AccountSummary = {
  user: { name: string | null; email: string; isAdmin: boolean } | null;
  favorites: string[];
};

/** "María José Pérez" → "MP"; sin nombre usa la primera letra del correo. */
export function initials(name: string | null | undefined, email: string): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return email.slice(0, 1).toUpperCase();
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase();
}

export const firstName = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] || null;

/**
 * Teléfono chileno → "+56 9 1234 5678". Acepta "912345678", "+56912345678",
 * "56 9 1234 5678" o fijo "+56 2 2345 6789". Devuelve null si no calza.
 */
export function normalizeChileanPhone(raw: string): string | null {
  const digits = raw.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  const local = digits.startsWith("56") && digits.length === 11 ? digits.slice(2) : digits;
  if (!/^[2-9]\d{8}$/.test(local)) return null;
  return `+56 ${local[0]} ${local.slice(1, 5)} ${local.slice(5)}`;
}

export const profileSchema = z.object({
  full_name: z.string().trim().min(2, "Escribe tu nombre y apellido.").max(80, "Máximo 80 caracteres."),
  phone: z
    .string()
    .trim()
    .max(20, "Escribe un teléfono válido, por ejemplo +56 9 1234 5678.")
    .transform((v, ctx) => {
      if (v === "") return null;
      const n = normalizeChileanPhone(v);
      if (!n) {
        ctx.addIssue({ code: "custom", message: "Escribe un teléfono chileno válido, por ejemplo +56 9 1234 5678." });
        return z.NEVER;
      }
      return n;
    }),
});

export const passwordSchema = z
  .object({
    current_password: z.string().max(128).optional(),
    password: z.string().min(8, "La nueva contraseña debe tener al menos 8 caracteres.").max(128, "Máximo 128 caracteres."),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { message: "Las contraseñas no coinciden.", path: ["confirm"] });
