"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Banner, Btn } from "@/components/ui";
import { cn, formatDateTime } from "@/lib/format";
import { deleteFaq, discardMenuDraft, publishMenu, reorderFaqs, restoreRevision, saveFaq, saveMenuDraft, saveSiteSettings } from "../actions";
import { FAQ_PLACEMENTS, FAQ_PLACEMENT_LABEL, MENU_LABEL, SECTION_LABEL, SECTION_TYPES, type CmsResult, type FaqPlacement, type MenuData, type MenuItem, type SettingsGroup, type SiteSettings } from "../schemas";
import type { AdminFaq, AdminMenu, AdminRevision, AdminSection } from "../queries";
import { ImageField, type Errors } from "./fields";

type Notice = { tone: "success" | "error" | "info"; text: string } | null;

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);
  const [errors, setErrors] = useState<Errors>({});
  const run = (fn: () => Promise<CmsResult<unknown>>, after?: (r: CmsResult<unknown>) => void) =>
    start(async () => {
      const r = await fn();
      setNotice({ tone: r.ok ? "success" : "error", text: r.message });
      setErrors(r.ok ? {} : r.fieldErrors ?? {});
      if (r.ok) router.refresh();
      after?.(r);
    });
  return { pending, notice, errors, run };
}

function Text({ id, label, value, onChange, error, max, hint, rows, type = "text", inputMode }: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  max?: number;
  hint?: string;
  rows?: number;
  type?: string;
  inputMode?: "text" | "email" | "numeric" | "url" | "tel";
}) {
  const props = { id, value, className: cn("input", rows ? "input--area" : false, error && "is-invalid"), "aria-invalid": Boolean(error), "aria-describedby": error || hint ? `${id}-msg` : undefined };
  return (
    <div className={cn("field-group", error && "has-error")}>
      <label htmlFor={id} className="field-label cms-label">
        <span>{label}</span>
        {max ? <small className={cn("cms-count", value.length > max && "is-over")}>{value.length}/{max}</small> : null}
      </label>
      {rows ? <textarea rows={rows} {...props} onChange={(e) => onChange(e.target.value)} /> : <input type={type} inputMode={inputMode} {...props} onChange={(e) => onChange(e.target.value)} />}
      {error ? <p id={`${id}-msg`} className="field-msg field-msg--error" role="alert">{error}</p> : hint ? <p id={`${id}-msg`} className="field-msg">{hint}</p> : null}
    </div>
  );
}

/* ------------------------------- Menú y footer ------------------------------- */

export function MenusPanel({ menus }: { menus: AdminMenu[] }) {
  return (
    <div className="stack cms">
      <p className="muted">Cada menú se guarda como borrador; revisa con <a className="link-underline" href="/api/admin/contenido/vista-previa" target="_blank" rel="noopener">Vista previa</a> y publica. El teléfono, correo y dirección del footer se editan en <a className="link-underline" href="/admin/contenido?tab=marca">Marca y contacto</a>.</p>
      {menus.map((m) => <MenuEditor key={m.key + m.updated_at} menu={m} />)}
    </div>
  );
}

function MenuEditor({ menu }: { menu: AdminMenu }) {
  const initial = menu.draft ?? menu.published;
  const [value, setValue] = useState<MenuData>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const { pending, notice, errors, run } = useRun();
  const dirty = JSON.stringify(value) !== saved;
  const items = value.items;
  const setItem = (i: number, patch: Partial<MenuItem>) => setValue({ ...value, items: items.map((it, k) => (k === i ? { ...it, ...patch } : it)) });
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setValue({ ...value, items: next });
  };
  const id = `menu-${menu.key}`;
  const showTitle = menu.key.startsWith("footer");
  return (
    <section className="aform cms-menu" aria-labelledby={`${id}-h`}>
      <div className="cms-menu__head">
        <h2 className="h4" id={`${id}-h`}>{MENU_LABEL[menu.key]}</h2>
        {menu.draft || dirty ? <Badge tone="warn">Cambios sin publicar</Badge> : <Badge tone="ok">Publicado</Badge>}
      </div>
      {showTitle ? <Text id={`${id}-title`} label="Título de la columna" value={value.title} max={40} error={errors.title} onChange={(v) => setValue({ ...value, title: v })} /> : null}
      <ol className="cms-list__items">
        {items.map((it, i) => (
          <li key={i} className={cn("cms-link", (errors[`items.${i}.label`] || errors[`items.${i}.href`]) && "has-error")}>
            <Text id={`${id}-${i}-label`} label={`Texto ${i + 1}`} value={it.label} max={40} error={errors[`items.${i}.label`]} onChange={(v) => setItem(i, { label: v })} />
            <Text id={`${id}-${i}-href`} label="Destino" value={it.href} error={errors[`items.${i}.href`]} inputMode="url" onChange={(v) => setItem(i, { href: v })} />
            <div className="cms-link__tools">
              <label className="check"><input type="checkbox" checked={it.highlight} onChange={(e) => setItem(i, { highlight: e.target.checked })} /> <span>Destacar</span></label>
              <button type="button" className="cms-icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir enlace ${i + 1}`}>↑</button>
              <button type="button" className="cms-icon" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`Bajar enlace ${i + 1}`}>↓</button>
              <button type="button" className="cms-icon cms-icon--danger" onClick={() => setValue({ ...value, items: items.filter((_, k) => k !== i) })} aria-label={`Quitar enlace ${i + 1}`}>✕</button>
            </div>
          </li>
        ))}
      </ol>
      {items.length < 14 ? <button type="button" className="chip chip--sm cms-add-link" onClick={() => setValue({ ...value, items: [...items, { label: "Nuevo enlace", href: "/coleccion", highlight: false }] })}>+ Agregar enlace</button> : null}
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <div className="cms-drawer__btns">
        <Btn type="button" variant="ghost" loading={pending} disabled={!dirty} onClick={() => run(() => saveMenuDraft(menu.key, value), (r) => { if (r.ok) setSaved(JSON.stringify(value)); })}>Guardar borrador</Btn>
        <Btn
          type="button"
          loading={pending}
          disabled={!menu.draft && !dirty}
          onClick={() => {
            if (!confirm("¿Publicar este menú? Se verá en la tienda de inmediato.")) return;
            run(async () => {
              if (dirty) {
                const s = await saveMenuDraft(menu.key, value);
                if (!s.ok) return s;
              }
              return publishMenu(menu.key);
            });
          }}
        >
          Publicar
        </Btn>
        {menu.draft ? <button type="button" className="link-underline" disabled={pending} onClick={() => { if (confirm("¿Descartar el borrador del menú?")) run(() => discardMenuDraft(menu.key)); }}>Descartar borrador</button> : null}
      </div>
    </section>
  );
}

/* ---------------------------- Preguntas frecuentes ---------------------------- */

export function FaqPanel({ faqs }: { faqs: AdminFaq[] }) {
  const { pending, notice, run } = useRun();
  const [order, setOrder] = useState(faqs.map((f) => f.id));
  const [adding, setAdding] = useState(false);
  const byId = new Map(faqs.map((f) => [f.id, f]));
  const rows = order.map((id) => byId.get(id)).filter((f): f is AdminFaq => Boolean(f));
  const known = new Set(order);
  for (const f of faqs) if (!known.has(f.id)) rows.push(f);
  const move = (i: number, d: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setOrder(ids);
    run(() => reorderFaqs(ids));
  };
  return (
    <div className="stack cms">
      <p className="muted">Se publican al guardar. Las respuestas admiten enlaces <code>[texto](/ruta)</code> y variables como <code>{"{envio_gratis_desde}"}</code> o <code>{"{whatsapp}"}</code>, que se actualizan solas.</p>
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <ol className="cms-faqs" aria-busy={pending}>
        {rows.map((f, i) => (
          <li key={f.id} className={cn("cms-faq", !f.visible && "is-hidden")}>
            <details>
              <summary>
                <span className="cms-faq__q">{f.question}</span>
                <span className="cms-faq__meta">
                  {!f.visible ? <Badge>Oculta</Badge> : null}
                  {f.placements.map((p) => <Badge key={p} tone="info">{FAQ_PLACEMENT_LABEL[p]}</Badge>)}
                </span>
              </summary>
              <FaqForm faq={f} onDone={() => undefined} />
            </details>
            <span className="cms-row__move">
              <button type="button" className="cms-icon" onClick={() => move(i, -1)} disabled={i === 0 || pending} aria-label={`Subir pregunta ${i + 1}`}>↑</button>
              <button type="button" className="cms-icon" onClick={() => move(i, 1)} disabled={i === rows.length - 1 || pending} aria-label={`Bajar pregunta ${i + 1}`}>↓</button>
            </span>
          </li>
        ))}
        {rows.length === 0 ? <li className="cms-empty">Aún no hay preguntas.</li> : null}
      </ol>
      {adding ? (
        <div className="aform"><h2 className="h4">Nueva pregunta</h2><FaqForm onDone={() => setAdding(false)} /></div>
      ) : (
        <button type="button" className="chip" onClick={() => setAdding(true)}>+ Agregar pregunta</button>
      )}
    </div>
  );
}

function FaqForm({ faq, onDone }: { faq?: AdminFaq; onDone: () => void }) {
  const [q, setQ] = useState(faq?.question ?? "");
  const [a, setA] = useState(faq?.answer ?? "");
  const [placements, setPlacements] = useState<FaqPlacement[]>(faq?.placements ?? ["home"]);
  const [visible, setVisible] = useState(faq?.visible ?? true);
  const { pending, notice, errors, run } = useRun();
  const id = `faq-${faq?.id.slice(0, 8) ?? "nueva"}`;
  return (
    <form className="cms-form cms-faq__form" noValidate onSubmit={(e) => { e.preventDefault(); run(() => saveFaq(faq?.id ?? null, { question: q, answer: a, placements, visible }), (r) => { if (r.ok && !faq) onDone(); }); }}>
      <Text id={`${id}-q`} label="Pregunta" value={q} onChange={setQ} max={200} error={errors.question} />
      <Text id={`${id}-a`} label="Respuesta" value={a} onChange={setA} max={2000} rows={5} error={errors.answer} />
      <fieldset className="cms-fs">
        <legend>Dónde aparece</legend>
        <div className="chips">
          {FAQ_PLACEMENTS.map((p) => (
            <label key={p} className={cn("chip chip--check", placements.includes(p) && "is-on")}>
              <input type="checkbox" className="sr-only" checked={placements.includes(p)} onChange={() => setPlacements(placements.includes(p) ? placements.filter((x) => x !== p) : [...placements, p])} />
              {FAQ_PLACEMENT_LABEL[p]}
            </label>
          ))}
        </div>
        {errors.placements ? <p className="field-msg field-msg--error" role="alert">{errors.placements}</p> : <p className="field-msg">Hoy solo la portada muestra preguntas; Envíos y Ficha quedan listas para usar.</p>}
      </fieldset>
      <label className="check"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> <span>Visible</span></label>
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <div className="cms-drawer__btns">
        <Btn type="submit" loading={pending}>{faq ? "Guardar y publicar" : "Agregar pregunta"}</Btn>
        {faq ? <button type="button" className="link-underline danger" disabled={pending} onClick={() => { if (confirm("¿Eliminar esta pregunta? Podrás recuperarla desde el Historial.")) run(() => deleteFaq(faq.id)); }}>Eliminar</button> : <button type="button" className="link-underline" onClick={onDone}>Cancelar</button>}
      </div>
    </form>
  );
}

/* ------------------------------ Marca y contacto ------------------------------ */

function GroupForm<G extends SettingsGroup>({ group, title, intro, initial, children }: {
  group: G;
  title: string;
  intro?: string;
  initial: SiteSettings[G];
  children: (v: SiteSettings[G], set: (patch: Partial<SiteSettings[G]>) => void, errors: Errors) => React.ReactNode;
}) {
  const [value, setValue] = useState(initial);
  const { pending, notice, errors, run } = useRun();
  const dirty = JSON.stringify(value) !== JSON.stringify(initial);
  return (
    <form className="aform cms-form" noValidate aria-labelledby={`g-${group}`} onSubmit={(e) => { e.preventDefault(); run(() => saveSiteSettings(group, value)); }}>
      <div><h2 className="h4" id={`g-${group}`}>{title}</h2>{intro ? <p className="muted">{intro}</p> : null}</div>
      {children(value, (patch) => setValue({ ...value, ...patch }), errors)}
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <Btn type="submit" loading={pending} disabled={!dirty}>Guardar y publicar</Btn>
    </form>
  );
}

const img = (src: string) => ({ src, alt: "logo", focal: "" });

export function BrandPanel({ settings }: { settings: SiteSettings }) {
  return (
    <div className="stack cms">
      <p className="muted">Un solo lugar para estos datos: los usan el pie de página, el menú, la página de contacto, las preguntas frecuentes, los correos y los datos para Google. Se publican al guardar.</p>
      <GroupForm group="contact" title="Contacto" initial={settings.contact} intro="El WhatsApp se sincroniza con Configuración.">
        {(v, set, e) => (
          <div className="aform__grid">
            <Text id="c-wa" label="WhatsApp (solo números, con 56)" value={v.whatsapp} inputMode="numeric" error={e.whatsapp} onChange={(x) => set({ whatsapp: x })} />
            <Text id="c-phone" label="Teléfono visible (opcional)" value={v.phone_display} max={30} hint="Si lo dejas vacío, se usa el WhatsApp (+56 9 …)." error={e.phone_display} onChange={(x) => set({ phone_display: x })} />
            <Text id="c-hours" label="Horario de atención" value={v.hours} max={80} error={e.hours} onChange={(x) => set({ hours: x })} />
            <Text id="c-email" label="Correo de contacto" type="email" inputMode="email" value={v.email} error={e.email} onChange={(x) => set({ email: x })} />
            <Text id="c-email-note" label="Nota del correo" value={v.email_note} max={80} error={e.email_note} onChange={(x) => set({ email_note: x })} />
            <Text id="c-address" label="Dirección" value={v.address} max={200} error={e.address} onChange={(x) => set({ address: x })} />
            <Text id="c-address-note" label="Nota de dirección (pie de página)" value={v.address_note} max={120} error={e.address_note} onChange={(x) => set({ address_note: x })} />
            <Text id="c-address-detail" label="Nota de dirección (/contacto)" value={v.address_detail} max={160} error={e.address_detail} onChange={(x) => set({ address_detail: x })} />
          </div>
        )}
      </GroupForm>
      <GroupForm group="socials" title="Redes sociales" initial={settings.socials}>
        {(v, set, e) => (
          <div className="aform__grid">
            <Text id="s-ig" label="Instagram (URL)" value={v.instagram} inputMode="url" error={e.instagram} onChange={(x) => set({ instagram: x })} />
            <Text id="s-ig-h" label="Usuario de Instagram" value={v.instagram_handle} error={e.instagram_handle} onChange={(x) => set({ instagram_handle: x })} />
            <Text id="s-tt" label="TikTok (URL)" value={v.tiktok} inputMode="url" error={e.tiktok} onChange={(x) => set({ tiktok: x })} />
            <Text id="s-fb" label="Facebook (URL)" value={v.facebook} inputMode="url" error={e.facebook} onChange={(x) => set({ facebook: x })} />
          </div>
        )}
      </GroupForm>
      <GroupForm group="policies" title="Políticas" initial={settings.policies} intro="Se usan en las preguntas frecuentes, /envios, la ficha de producto y los datos para Google.">
        {(v, set, e) => (
          <div className="aform__grid">
            <Text id="p-w" label="Años de garantía" type="number" inputMode="numeric" value={String(v.warranty_years)} error={e.warranty_years} onChange={(x) => set({ warranty_years: Number(x) })} />
            <Text id="p-r" label="Días para cambios" type="number" inputMode="numeric" value={String(v.return_days)} error={e.return_days} onChange={(x) => set({ return_days: Number(x) })} />
            <Text id="p-c" label="Hora de corte de despacho" type="time" value={v.cutoff_hour} error={e.cutoff_hour} onChange={(x) => set({ cutoff_hour: x })} />
            <Text id="p-rm" label="Plazo RM (días hábiles)" value={v.rm_days} max={20} error={e.rm_days} onChange={(x) => set({ rm_days: x })} />
            <Text id="p-reg" label="Plazo regiones (días hábiles)" value={v.regions_days} max={20} error={e.regions_days} onChange={(x) => set({ regions_days: x })} />
            <Text id="p-pt" label="Medios de pago (título)" value={v.payments_title} max={60} error={e.payments_title} onChange={(x) => set({ payments_title: x })} />
            <Text id="p-px" label="Medios de pago (detalle)" value={v.payments_text} max={160} error={e.payments_text} onChange={(x) => set({ payments_text: x })} />
          </div>
        )}
      </GroupForm>
      <GroupForm group="brand" title="Marca" initial={settings.brand}>
        {(v, set, e) => (
          <>
            <div className="aform__grid">
              <Text id="b-name" label="Nombre de la tienda" value={v.name} max={60} error={e.name} onChange={(x) => set({ name: x })} />
              <Text id="b-legal" label="Razón social" value={v.legal_name} max={120} error={e.legal_name} onChange={(x) => set({ legal_name: x })} />
            </div>
            <Text id="b-claim" label="Frase del pie de página (Enter = salto de línea)" value={v.claim} rows={2} max={160} error={e.claim} onChange={(x) => set({ claim: x })} />
            <ImageField id="b-logo" label="Logo (fondo claro)" value={img(v.logo_url)} onChange={(x) => set({ logo_url: x.src })} errors={{ src: e.logo_url }} srcOnly />
            <ImageField id="b-logo-l" label="Logo (fondo oscuro, pie de página)" value={img(v.logo_light_url)} onChange={(x) => set({ logo_light_url: x.src })} errors={{ src: e.logo_light_url }} srcOnly />
            <ImageField id="b-fav" label="Ícono del sitio (favicon)" value={img(v.favicon_url)} onChange={(x) => set({ favicon_url: x.src })} errors={{ src: e.favicon_url }} srcOnly />
          </>
        )}
      </GroupForm>
    </div>
  );
}

/* ------------------------------------ SEO ------------------------------------ */

export function SeoPanel({ settings }: { settings: SiteSettings }) {
  return (
    <div className="stack cms">
      <GroupForm group="seo" title="SEO por defecto" initial={settings.seo} intro="Título y descripción que muestran Google y las redes cuando una página no define los suyos.">
        {(v, set, e) => (
          <>
            <Text id="seo-t" label="Título de la portada" value={v.title_default} max={70} hint="Ideal: hasta 60–70 caracteres." error={e.title_default} onChange={(x) => set({ title_default: x })} />
            <Text id="seo-tt" label="Plantilla de títulos" value={v.title_template} max={60} hint="%s = título de cada página. Ej.: %s · Allister Eyewear" error={e.title_template} onChange={(x) => set({ title_template: x })} />
            <Text id="seo-d" label="Descripción" value={v.description} rows={3} max={160} hint="Google muestra unos 155–160 caracteres." error={e.description} onChange={(x) => set({ description: x })} />
            <ImageField id="seo-og" label="Imagen al compartir (1200×630)" value={img(v.og_image)} onChange={(x) => set({ og_image: x.src })} errors={{ src: e.og_image }} srcOnly />
            <div className="cms-snippet" aria-label="Vista previa en Google">
              <p className="cms-snippet__url">allister-eyewear.com</p>
              <p className="cms-snippet__title">{v.title_default || "—"}</p>
              <p className="cms-snippet__desc">{v.description.length > 160 ? `${v.description.slice(0, 157)}…` : v.description}</p>
            </div>
          </>
        )}
      </GroupForm>
    </div>
  );
}

/* --------------------------------- Historial --------------------------------- */

const ENTITY_LABEL: Record<AdminRevision["entity"], string> = { section: "Sección", menu: "Menú", faq: "Pregunta", settings: "Ajustes" };
const SETTINGS_LABEL: Record<string, string> = { brand: "Marca", contact: "Contacto", socials: "Redes", policies: "Políticas", seo: "SEO" };

export function HistoryPanel({ revisions, sections, faqs }: { revisions: AdminRevision[]; sections: AdminSection[]; faqs: AdminFaq[] }) {
  const { pending, notice, run } = useRun();
  const sectionType = new Map(sections.map((s) => [s.id, s.type]));
  const faqQ = new Map(faqs.map((f) => [f.id, f.question]));
  const what = (r: AdminRevision) => {
    if (r.entity === "section") {
      const t = sectionType.get(r.entity_id);
      return t && (SECTION_TYPES as readonly string[]).includes(t) ? SECTION_LABEL[t as keyof typeof SECTION_LABEL] : "Sección eliminada";
    }
    if (r.entity === "menu") return MENU_LABEL[r.entity_id as keyof typeof MENU_LABEL] ?? r.entity_id;
    if (r.entity === "faq") return faqQ.get(r.entity_id) ?? "Pregunta eliminada";
    return SETTINGS_LABEL[r.entity_id] ?? r.entity_id;
  };
  return (
    <div className="stack cms">
      <p className="muted">Antes de cada cambio publicado se guarda la versión anterior. Restaurar una sección o un menú la deja como <strong>borrador</strong> para que la revises; preguntas y ajustes se aplican al tiro.</p>
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
      <div className="atable-wrap"><table className="atable">
        <thead><tr><th>Fecha</th><th>Qué</th><th>Versión</th><th>Por</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>
          {revisions.map((r) => (
            <tr key={r.id}>
              <td className="nowrap">{formatDateTime(r.created_at)}</td>
              <td>{ENTITY_LABEL[r.entity]} · {what(r)}</td>
              <td><small>{r.note}</small></td>
              <td><small>{r.author}</small></td>
              <td className="num"><button type="button" className="link-underline" disabled={pending} onClick={() => { if (confirm("¿Restaurar esta versión?")) run(() => restoreRevision(r.id)); }}>Restaurar</button></td>
            </tr>
          ))}
          {revisions.length === 0 ? <tr><td colSpan={5} className="atable__empty">Aún no hay versiones guardadas. Aparecen al publicar el primer cambio.</td></tr> : null}
        </tbody>
      </table></div>
    </div>
  );
}

