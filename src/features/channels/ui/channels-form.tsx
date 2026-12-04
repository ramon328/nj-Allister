"use client";
import { useState, useTransition } from "react";
import { Banner, Btn, Field, Input } from "@/components/ui";
import { saveTrackingSettings } from "../actions";
import type { TrackingSettings } from "../schemas";

type Key = Exclude<keyof TrackingSettings, "tiktok_verification_name">;
type Spec = { key: Key; label: string; hint: string; placeholder?: string };

const GROUPS: Array<{ title: string; intro: string; fields: Spec[] }> = [
  {
    title: "Meta (Instagram y Facebook)",
    intro: "Conjunto de datos (pixel) del Administrador de eventos y verificación del dominio del Business Manager.",
    fields: [
      { key: "meta_pixel_id", label: "ID del pixel / conjunto de datos", hint: "Administrador de eventos → Orígenes de datos → tu conjunto de datos → ID (15-16 números).", placeholder: "123456789012345" },
      { key: "meta_domain_verification", label: "Verificación de dominio (etiqueta meta)", hint: "Configuración del negocio → Seguridad de la marca → Dominios → Agregar → «Etiqueta meta». Pega la etiqueta completa o solo el código.", placeholder: '<meta name="facebook-domain-verification" content="…" />' },
      { key: "meta_test_event_code", label: "Código de prueba (opcional)", hint: "Solo mientras pruebas: Administrador de eventos → Probar eventos. Déjalo vacío en producción.", placeholder: "TEST12345" },
    ],
  },
  {
    title: "TikTok",
    intro: "Pixel del Administrador de anuncios (Herramientas → Eventos → Eventos web).",
    fields: [
      { key: "tiktok_pixel_id", label: "Código del pixel", hint: "Herramientas → Eventos → Eventos web → tu pixel → ID (≈20 letras y números).", placeholder: "C1A2B3C4D5E6F7G8H9I0" },
      { key: "tiktok_site_verification", label: "Verificación del sitio (etiqueta meta, opcional)", hint: "Si TikTok te pide verificar el sitio con una etiqueta <meta>, pégala completa aquí.", placeholder: '<meta name="tiktok-…" content="…" />' },
      { key: "tiktok_test_event_code", label: "Código de prueba (opcional)", hint: "Solo mientras pruebas: Eventos → tu pixel → Probar eventos.", placeholder: "TEST12345" },
    ],
  },
  {
    title: "Google",
    intro: "Analytics 4 para medir visitas y ventas, y verificación para Merchant Center / Search Console.",
    fields: [
      { key: "ga4_id", label: "ID de medición de Google Analytics 4", hint: "Analytics → Administrar → Flujos de datos → Web → ID de medición.", placeholder: "G-XXXXXXXXXX" },
      { key: "google_site_verification", label: "Verificación de Google (etiqueta meta, opcional)", hint: "Search Console o Merchant Center → verificar con etiqueta HTML. Pega la etiqueta completa o solo el código.", placeholder: '<meta name="google-site-verification" content="…" />' },
    ],
  },
];

export function ChannelsForm({ initial }: { initial: TrackingSettings }) {
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(value) !== JSON.stringify(saved);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    start(async () => {
      const r = await saveTrackingSettings(value);
      setErrors(r.ok ? {} : r.fieldErrors ?? {});
      setNotice({ tone: r.ok ? "success" : "error", text: r.message });
      if (r.ok) setSaved(value);
    });
  }

  return (
    <form className="aform" noValidate onSubmit={submit} aria-label="IDs de seguimiento">
      {GROUPS.map((g) => (
        <fieldset key={g.title} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="h4">{g.title}</legend>
          <p className="muted">{g.intro}</p>
          <div className="aform__grid">
            {g.fields.map((f) => (
              <Field key={f.key} label={f.label} name={`trk-${f.key}`} hint={f.hint} error={errors[f.key]}>
                <Input
                  name={`trk-${f.key}`}
                  value={value[f.key]}
                  placeholder={f.placeholder}
                  autoComplete="off"
                  spellCheck={false}
                  error={errors[f.key]}
                  onChange={(e) => setValue({ ...value, [f.key]: e.target.value })}
                />
              </Field>
            ))}
          </div>
        </fieldset>
      ))}
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <Btn type="submit" loading={pending} disabled={!dirty}>Guardar</Btn>
    </form>
  );
}
