// Utilidades puras para las plantillas: escape, URLs seguras, formato y reemplazo de variables.
import { formatCLP } from "@/lib/format";
import type { MailAddress, MailTemplateOverrides, OrderMailData } from "../types";

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapa texto para HTML (contenido y atributos). */
export const esc = (value: string | number | null | undefined): string =>
  String(value ?? "").replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c);

/** Solo deja pasar http(s), mailto y tel; cualquier otra cosa queda en "#". Devuelve el valor ya escapado para atributo. */
export const safeUrl = (url: string | null | undefined): string => {
  const u = (url ?? "").trim();
  return /^(https?:\/\/|mailto:|tel:)/i.test(u) ? esc(u) : "#";
};

export const money = (n: number) => formatCLP(n);
const longDate = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Santiago" });
/** "28 de noviembre de 2026" (vacío si la fecha es inválida). */
export const dateTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : longDate.format(d);
};

export const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? "";

/** Reemplaza {numero} y {nombre} (primer nombre) en un texto plano. */
export const fill = (template: string, data: Pick<OrderMailData, "number" | "customerName">) =>
  template.replace(/\{numero\}/g, String(data.number)).replace(/\{nombre\}/g, firstName(data.customerName) || "hola");

/** Texto efectivo: override no vacío, si no el por defecto. */
export const pick = (override: string | undefined, fallback: string) => (override && override.trim() ? override.trim() : fallback);

export type ResolvedCopy = { subject: string; heading: string; intro: string };

export const resolveCopy = (
  defaults: ResolvedCopy,
  data: Pick<OrderMailData, "number" | "customerName">,
  overrides?: MailTemplateOverrides,
): ResolvedCopy => ({
  subject: fill(pick(overrides?.subject, defaults.subject), data),
  heading: fill(pick(overrides?.heading, defaults.heading), data),
  intro: fill(pick(overrides?.intro, defaults.intro), data),
});

/** Dirección en líneas legibles; vacío si no hay datos. */
export const addressLines = (a: MailAddress): string[] => {
  const street = [a.street, a.number].filter(Boolean).join(" ");
  const line1 = [street, a.apartment].filter(Boolean).join(", ");
  const line2 = [a.comuna, a.region].filter(Boolean).join(", ");
  return [line1, line2].filter((l) => l.trim().length > 0);
};

export const itemCount = (data: OrderMailData) => data.items.reduce((n, i) => n + i.quantity, 0);

/** Teléfono para tel: (deja dígitos y +). */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

export const waHref = (digits: string) => `https://wa.me/${digits.replace(/\D/g, "")}`;

/** Formato visible del WhatsApp chileno: 56950006843 → +56 9 5000 6843. */
export const prettyPhone = (digits: string) => {
  const d = digits.replace(/\D/g, "");
  const m = /^56(9)(\d{4})(\d{4})$/.exec(d);
  return m ? `+56 ${m[1]} ${m[2]} ${m[3]}` : `+${d}`;
};
