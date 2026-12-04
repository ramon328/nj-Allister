import { z } from "zod";

/* Ajustes de "Canales y seguimiento" (site_settings.tracking): IDs públicos de los pixeles y códigos de
   verificación de dominio. Sin secretos: los tokens de las APIs de servidor viven en variables de entorno.
   Compartido entre servidor (acción) y cliente (formulario). */

/** Del texto pegado saca el `content` (si pegaron la etiqueta <meta … content="…"> completa) o lo deja tal cual. */
export function extractMetaContent(raw: string): string {
  const m = /content\s*=\s*["']([^"']*)["']/i.exec(raw);
  return (m ? m[1] : raw).trim();
}
/** Nombre de la etiqueta <meta name="…"> pegada, o "" si pegaron solo el código. */
export function extractMetaName(raw: string): string {
  const m = /name\s*=\s*["']([^"']*)["']/i.exec(raw);
  return m ? m[1].trim() : "";
}

const optional = (re: RegExp, msg: string, transform: (v: string) => string = (v) => v) =>
  z
    .string()
    .trim()
    .max(400)
    .transform(transform)
    .pipe(z.union([z.literal(""), z.string().regex(re, msg)]))
    .default("");

const verificationCode = optional(/^[A-Za-z0-9_\-.:=+/]{6,120}$/, "Pega el código (o la etiqueta <meta> completa).", extractMetaContent);

export const DEFAULT_TIKTOK_VERIFICATION_NAME = "tiktok-developers-site-verification";

export const trackingSchema = z.preprocess(
  (input) => {
    // Si en el campo de TikTok pegan la etiqueta completa, se respeta su `name`.
    if (input && typeof input === "object" && !Array.isArray(input)) {
      const o = { ...(input as Record<string, unknown>) };
      const raw = typeof o.tiktok_site_verification === "string" ? o.tiktok_site_verification : "";
      const name = extractMetaName(raw);
      if (name) o.tiktok_verification_name = name;
      return o;
    }
    return input;
  },
  z.object({
    meta_pixel_id: optional(/^\d{10,20}$/, "El ID del pixel (conjunto de datos) son 15-16 números.", (v) => v.replace(/\s/g, "")),
    ga4_id: optional(/^G-[A-Z0-9]{4,16}$/, "Formato G-XXXXXXXXXX.", (v) => v.toUpperCase().replace(/\s/g, "")),
    tiktok_pixel_id: optional(/^[A-Z0-9]{10,30}$/, "El código del pixel de TikTok son ~20 letras mayúsculas y números.", (v) => v.toUpperCase().replace(/\s/g, "")),
    meta_domain_verification: verificationCode,
    google_site_verification: verificationCode,
    tiktok_site_verification: verificationCode,
    tiktok_verification_name: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{2,60}$/i, "Nombre de etiqueta inválido.").default(DEFAULT_TIKTOK_VERIFICATION_NAME),
    meta_test_event_code: optional(/^TEST\d{3,12}$/, "Formato TEST12345 (Administrador de eventos → Probar eventos).", (v) => v.toUpperCase().replace(/\s/g, "")),
    tiktok_test_event_code: optional(/^TEST\d{3,12}$/, "Formato TEST12345 (Administrador de eventos → Probar eventos).", (v) => v.toUpperCase().replace(/\s/g, "")),
  }),
);

export type TrackingSettings = z.infer<typeof trackingSchema>;

export const DEFAULT_TRACKING: TrackingSettings = {
  meta_pixel_id: "",
  ga4_id: "",
  tiktok_pixel_id: "",
  meta_domain_verification: "",
  google_site_verification: "",
  tiktok_site_verification: "",
  tiktok_verification_name: DEFAULT_TIKTOK_VERIFICATION_NAME,
  meta_test_event_code: "",
  tiktok_test_event_code: "",
};

/** Lo que necesita el navegador: solo IDs públicos ya validados (vacío = esa plataforma no se carga). */
export type PixelConfig = { meta: string; ga4: string; tiktok: string };

export const hasAnyPixel = (c: PixelConfig) => Boolean(c.meta || c.ga4 || c.tiktok);

/** Variables de entorno (opcionales) que mandan sobre lo guardado en el panel. */
export const PIXEL_ENV = { meta: "META_PIXEL_ID", ga4: "GA4_MEASUREMENT_ID", tiktok: "TIKTOK_PIXEL_ID" } as const;

/**
 * IDs efectivos: la variable de entorno manda (útil para pruebas o para fijarlo desde Vercel); si no, el panel.
 * Cada valor se revalida: un ID con formato inválido no se inyecta en la página.
 */
export function resolvePixels(saved: Pick<TrackingSettings, "meta_pixel_id" | "ga4_id" | "tiktok_pixel_id">, env: Record<string, string | undefined>): PixelConfig {
  const pick = (envValue: string | undefined, dbValue: string, re: RegExp) => {
    const v = (envValue ?? "").trim() || dbValue;
    return re.test(v) ? v : "";
  };
  return {
    meta: pick(env[PIXEL_ENV.meta], saved.meta_pixel_id, /^\d{10,20}$/),
    ga4: pick(env[PIXEL_ENV.ga4]?.toUpperCase(), saved.ga4_id, /^G-[A-Z0-9]{4,16}$/),
    tiktok: pick(env[PIXEL_ENV.tiktok]?.toUpperCase(), saved.tiktok_pixel_id, /^[A-Z0-9]{10,30}$/),
  };
}

/** Parsea lo guardado: inválido o ausente → valores por defecto (nunca falla). */
export function parseTracking(raw: unknown): TrackingSettings {
  const merged = { ...DEFAULT_TRACKING, ...(raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}) };
  const r = trackingSchema.safeParse(merged);
  return r.success ? r.data : DEFAULT_TRACKING;
}
