"use client";
import { useState } from "react";
import { cn } from "@/lib/format";
import { FAQ_PLACEMENTS, FAQ_PLACEMENT_LABEL, type FaqPlacement, type SettingsGroup, type SiteSettings } from "../schemas";
import { ImageField, type Errors } from "../ui/fields";

/* Formularios del editor para ajustes globales: controlados por el documento del editor,
   así cada tecla queda en el BORRADOR (autoguardado) y se ve al tiro en la vista previa. */

type FieldSpec = { key: string; label: string; kind?: "text" | "area" | "number" | "time" | "image" | "email"; max?: number; hint?: string; rows?: number };

export const GROUP_FIELDS: Record<SettingsGroup, { title: string; intro?: string; fields: FieldSpec[] }> = {
  brand: {
    title: "Marca y logo",
    fields: [
      { key: "name", label: "Nombre de la tienda", max: 60 },
      { key: "legal_name", label: "Razón social", max: 120 },
      { key: "claim", label: "Frase del pie de página (Enter = salto de línea)", kind: "area", rows: 2, max: 160 },
      { key: "logo_url", label: "Logo (fondo claro, encabezado)", kind: "image" },
      { key: "logo_light_url", label: "Logo (fondo oscuro, pie de página)", kind: "image" },
      { key: "favicon_url", label: "Ícono del sitio (favicon)", kind: "image" },
    ],
  },
  contact: {
    title: "Contacto",
    intro: "Se usan en el pie de página, el menú del celular, /contacto, las preguntas y los correos.",
    fields: [
      { key: "whatsapp", label: "WhatsApp (solo números, con 56)", max: 20 },
      { key: "phone_display", label: "Teléfono visible (opcional)", max: 30, hint: "Vacío = se arma desde el WhatsApp." },
      { key: "hours", label: "Horario de atención", max: 80 },
      { key: "email", label: "Correo de contacto", kind: "email", max: 120 },
      { key: "email_note", label: "Nota del correo", max: 80 },
      { key: "address", label: "Dirección", max: 200 },
      { key: "address_note", label: "Nota de dirección (pie de página)", max: 120 },
      { key: "address_detail", label: "Nota de dirección (/contacto)", max: 160 },
    ],
  },
  socials: {
    title: "Redes sociales",
    fields: [
      { key: "instagram", label: "Instagram (enlace https://…)", max: 200 },
      { key: "instagram_handle", label: "Usuario de Instagram (@…)", max: 40 },
      { key: "tiktok", label: "TikTok (enlace https://…)", max: 200 },
      { key: "facebook", label: "Facebook (enlace https://…)", max: 200 },
    ],
  },
  policies: {
    title: "Políticas",
    intro: "Se usan en Envíos, preguntas frecuentes, la ficha de producto y Google.",
    fields: [
      { key: "warranty_years", label: "Años de garantía", kind: "number" },
      { key: "return_days", label: "Días para cambios", kind: "number" },
      { key: "cutoff_hour", label: "Hora de corte de despacho", kind: "time" },
      { key: "rm_days", label: "Plazo Región Metropolitana (días hábiles)", max: 20 },
      { key: "regions_days", label: "Plazo regiones (días hábiles)", max: 20 },
      { key: "payments_title", label: "Medios de pago (título, pie de página)", max: 60 },
      { key: "payments_text", label: "Medios de pago (detalle)", max: 160 },
    ],
  },
  seo: {
    title: "SEO (Google y redes)",
    intro: "Título y descripción que muestran Google y las redes cuando una página no define los suyos.",
    fields: [
      { key: "title_default", label: "Título de la portada", max: 70, hint: "Ideal: hasta 60–70 caracteres." },
      { key: "title_template", label: "Plantilla de títulos", max: 60, hint: "%s = título de cada página. Ej.: %s · Allister Eyewear" },
      { key: "description", label: "Descripción", kind: "area", rows: 3, max: 160, hint: "Google muestra unos 155–160 caracteres." },
      { key: "og_image", label: "Imagen al compartir (1200×630)", kind: "image" },
    ],
  },
};

export function GroupForm<G extends SettingsGroup>({ group, value, errors, onChange }: { group: G; value: SiteSettings[G]; errors: Errors; onChange: (v: SiteSettings[G], field: string) => void }) {
  const spec = GROUP_FIELDS[group];
  const rec = value as Record<string, unknown>;
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v } as SiteSettings[G], k);
  return (
    <fieldset className="tgroupform" aria-labelledby={`g-${group}`}>
      <h3 className="tgroupform__title" id={`g-${group}`}>{spec.title}</h3>
      {spec.intro ? <p className="tpanel__intro">{spec.intro}</p> : null}
      {spec.fields.map((f) => {
        const id = `g-${group}-${f.key}`;
        const err = errors[f.key];
        const raw = rec[f.key];
        const v = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
        if (f.kind === "image") {
          return <ImageField key={f.key} id={id} label={f.label} value={{ src: v, alt: f.label, focal: "" }} onChange={(x) => set(f.key, x.src)} errors={{ src: err }} srcOnly />;
        }
        const common = {
          id,
          value: v,
          className: cn("input", f.kind === "area" && "input--area", err && "is-invalid"),
          "aria-invalid": Boolean(err),
          "aria-describedby": err || f.hint ? `${id}-msg` : undefined,
        };
        return (
          <div key={f.key} className={cn("field-group", err && "has-error")}>
            <label htmlFor={id} className="field-label cms-label">
              <span>{f.label}</span>
              {f.max ? <small className={cn("cms-count", v.length > f.max && "is-over")}>{v.length}/{f.max}</small> : null}
            </label>
            {f.kind === "area" ? (
              <textarea rows={f.rows ?? 3} {...common} onChange={(e) => set(f.key, e.target.value)} />
            ) : (
              <input
                type={f.kind === "number" ? "number" : f.kind === "time" ? "time" : f.kind === "email" ? "email" : "text"}
                inputMode={f.kind === "number" ? "numeric" : undefined}
                {...common}
                onChange={(e) => set(f.key, f.kind === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)}
              />
            )}
            {err ? <p id={`${id}-msg`} className="field-msg field-msg--error" role="alert">{err}</p> : f.hint ? <p id={`${id}-msg`} className="field-msg">{f.hint}</p> : null}
          </div>
        );
      })}
    </fieldset>
  );
}

/* --------------------------------- anuncios --------------------------------- */

export function AnnouncementEditor({ lines, errors, onChange }: { lines: string[]; errors: Errors; onChange: (lines: string[], field: string) => void }) {
  const list = lines.length ? lines : [""];
  return (
    <div className="tsettings">
      <p className="tpanel__intro">Frases que pasan en la franja superior (máximo 6). Se guardan solas como borrador y se ven en la tienda al publicar.</p>
      <ol className="tannounce">
        {list.map((l, i) => (
          <li key={i}>
            <input className={cn("input", errors[String(i)] && "is-invalid")} aria-label={`Frase ${i + 1}`} value={l} maxLength={160} placeholder="Ej.: Envío gratis desde $39.990" onChange={(e) => onChange(list.map((x, k) => (k === i ? e.target.value : x)), `a${i}`)} />
            <button type="button" className="ticon ticon--danger" aria-label={`Quitar frase ${i + 1}`} onClick={() => onChange(list.length > 1 ? list.filter((_, k) => k !== i) : [], "")}><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
          </li>
        ))}
      </ol>
      {errors._ ? <p className="field-msg field-msg--error" role="alert">{errors._}</p> : null}
      {list.length < 6 ? <button type="button" className="chip chip--sm" onClick={() => onChange([...list, ""], "")}>+ Agregar frase</button> : null}
    </div>
  );
}

/* --------------------------------- preguntas --------------------------------- */

export type DocFaq = { id: string; question: string; answer: string; placements: FaqPlacement[]; visible: boolean; deleted: boolean };

export function FaqEditor({ faqs, errors, busy, onChange, onAdd }: {
  faqs: DocFaq[];
  errors: Record<string, Errors>;
  busy: boolean;
  onChange: (faqs: DocFaq[], field: string) => void;
  onAdd: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const alive = faqs.filter((f) => !f.deleted);
  // Al agregar una pregunta, se abre sola (la nueva es la última de la lista).
  const [seen, setSeen] = useState(alive.length);
  if (alive.length !== seen) {
    setSeen(alive.length);
    if (alive.length > seen) setOpen(alive[alive.length - 1].id);
  }
  const patch = (id: string, p: Partial<DocFaq>, field: string) => onChange(faqs.map((f) => (f.id === id ? { ...f, ...p } : f)), `${id}:${field}`);
  const move = (id: string, d: -1 | 1) => {
    const i = alive.findIndex((f) => f.id === id);
    const j = i + d;
    if (j < 0 || j >= alive.length) return;
    const ids = alive.map((f) => f.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    const byId = new Map(faqs.map((f) => [f.id, f]));
    onChange([...ids.map((x) => byId.get(x)!), ...faqs.filter((f) => f.deleted)], "");
  };
  return (
    <div className="tsettings">
      <p className="tpanel__intro">Se guardan solas como borrador. Las respuestas admiten [enlaces](/ruta) y variables como {"{envio_gratis_desde}"}.</p>
      <ol className="tfaqs">
        {alive.map((f, i) => {
          const e = errors[f.id] ?? {};
          const isOpen = open === f.id;
          return (
            <li key={f.id} className={cn("tfaq", !f.visible && "is-hidden", Object.keys(e).length > 0 && "has-error")} data-testid="editor-faq">
              <div className="tfaq__bar">
                <button type="button" className="tfaq__q" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : f.id)}>{f.question || "Pregunta sin título"}</button>
                <button type="button" className="ticon" aria-label={`Subir pregunta ${i + 1}`} disabled={i === 0} onClick={() => move(f.id, -1)}><svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6" /></svg></button>
                <button type="button" className="ticon" aria-label={`Bajar pregunta ${i + 1}`} disabled={i === alive.length - 1} onClick={() => move(f.id, 1)}><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg></button>
              </div>
              {isOpen ? (
                <div className="tfaq__body">
                  <div className={cn("field-group", e.question && "has-error")}>
                    <label className="field-label" htmlFor={`fq-${f.id}`}>Pregunta</label>
                    <input id={`fq-${f.id}`} className={cn("input", e.question && "is-invalid")} value={f.question} onChange={(ev) => patch(f.id, { question: ev.target.value }, "q")} />
                    {e.question ? <p className="field-msg field-msg--error" role="alert">{e.question}</p> : null}
                  </div>
                  <div className={cn("field-group", e.answer && "has-error")}>
                    <label className="field-label" htmlFor={`fa-${f.id}`}>Respuesta</label>
                    <textarea id={`fa-${f.id}`} rows={5} className={cn("input input--area", e.answer && "is-invalid")} value={f.answer} onChange={(ev) => patch(f.id, { answer: ev.target.value }, "a")} />
                    {e.answer ? <p className="field-msg field-msg--error" role="alert">{e.answer}</p> : null}
                  </div>
                  <fieldset className="cms-fs">
                    <legend>Dónde aparece</legend>
                    <div className="chips">
                      {FAQ_PLACEMENTS.map((p) => (
                        <label key={p} className={cn("chip chip--check", f.placements.includes(p) && "is-on")}>
                          <input type="checkbox" className="sr-only" checked={f.placements.includes(p)} onChange={() => patch(f.id, { placements: f.placements.includes(p) ? f.placements.filter((x) => x !== p) : [...f.placements, p] }, "p")} />
                          {FAQ_PLACEMENT_LABEL[p]}
                        </label>
                      ))}
                    </div>
                    {e.placements ? <p className="field-msg field-msg--error" role="alert">{e.placements}</p> : null}
                  </fieldset>
                  <div className="tsettings__foot">
                    <button type="button" className="tlink" onClick={() => patch(f.id, { visible: !f.visible }, "v")}>{f.visible ? "Ocultar pregunta" : "Mostrar pregunta"}</button>
                    <button type="button" className="tlink tlink--danger" onClick={() => onChange(faqs.map((x) => (x.id === f.id ? { ...x, deleted: true } : x)), "")}>Eliminar</button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
        {alive.length === 0 ? <li className="tmenu__empty">Aún no hay preguntas.</li> : null}
      </ol>
      <button type="button" className="tadd" onClick={onAdd} disabled={busy}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        Agregar pregunta
      </button>
    </div>
  );
}
