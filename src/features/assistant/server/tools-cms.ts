import "server-only";
import { z } from "zod";
import { adminLoadContent, type AdminSection } from "@/features/cms/queries";
import { discardSectionDraft, publishMenu, publishSection, reorderSections, saveFaq, deleteFaq, saveMenuDraft, saveSectionDraft, saveSiteSettings, setSectionVisible } from "@/features/cms/actions";
import { FAQ_PLACEMENTS, MENU_KEYS, MENU_LABEL, SECTION_LABEL, SECTION_TYPES, parseSectionData, issuesByPath, type CmsResult, type SectionType } from "@/features/cms/schemas";
import type { Json } from "@/lib/supabase/database.types";
import type { PreviewBlock } from "../types";
import { defineRead, defineWrite, type ExecResult } from "./define";
import { clip } from "./helpers";

/* Herramientas del asistente para el CMS (/admin/contenido). Leen con la sesión del admin y
   proponen cambios que, al confirmar, ejecutan las MISMAS acciones del panel (admin + Zod + historial). */

const isType = (t: string): t is SectionType => (SECTION_TYPES as readonly string[]).includes(t);
const label = (s: Pick<AdminSection, "type">) => (isType(s.type) ? SECTION_LABEL[s.type] : s.type);
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const toExec = (r: CmsResult<unknown>): ExecResult => ({ ok: r.ok, message: r.message, details: !r.ok && r.fieldErrors ? (r.fieldErrors as Json) : undefined });
/** Publica varias secciones (las que no tienen cambios se saltan), como "Guardar" en Personalizar tienda. */
async function publishSections(ids: string[]): Promise<CmsResult> {
  let n = 0;
  for (const id of ids) {
    const r = await publishSection(id);
    if (r.ok) n++;
    else if (r.message !== "No hay cambios sin publicar.") return r;
  }
  return { ok: true, message: n ? "Guardado. Ya se ve en la tienda." : "Sin cambios." };
}

const short = (v: unknown) => clip(typeof v === "string" ? v : JSON.stringify(v), 160) ?? "—";

/** Sección por id completo, prefijo de 8+ caracteres o número de posición (1 = primera). */
function findSection(sections: AdminSection[], ref: string): AdminSection | null {
  const r = ref.trim().toLowerCase();
  if (/^\d{1,2}$/.test(r)) return sections[Number(r) - 1] ?? null;
  if (r.length >= 8) return sections.find((s) => s.id.startsWith(r)) ?? null;
  return null;
}

export const cmsReadTools = [
  defineRead({
    name: "ver_contenido_sitio",
    description:
      "Contenido editable del sitio (CMS): secciones de la portada en orden (id, tipo, visible, programación, si tiene borrador y sus datos), menús (header, móvil, footer), preguntas frecuentes y datos de marca/contacto/redes/políticas.",
    schema: z.object({ incluir_datos: z.boolean().optional().describe("true: incluye el JSON completo de cada sección (por defecto true).") }),
    run: async ({ incluir_datos }) => {
      const c = await adminLoadContent("home");
      return {
        secciones: c.sections.map((s, i) => ({
          posicion: i + 1,
          id: s.id,
          tipo: s.type,
          nombre: label(s),
          visible: s.visible,
          desde: s.starts_at,
          hasta: s.ends_at,
          tiene_borrador: s.pending,
          datos: incluir_datos === false ? undefined : s.draft ?? s.data,
        })),
        menus: c.menus.map((m) => ({ clave: m.key, nombre: MENU_LABEL[m.key], titulo: (m.draft ?? m.published).title, enlaces: (m.draft ?? m.published).items, tiene_borrador: Boolean(m.draft) })),
        preguntas: c.faqs.map((f) => ({ id: f.id, pregunta: f.question, respuesta: clip(f.answer, 400), ubicaciones: f.placements, visible: f.visible })),
        marca: c.settings.brand,
        contacto: c.settings.contact,
        redes: c.settings.socials,
        politicas: c.settings.policies,
        nota: "Los textos admiten variables como {envio_gratis_desde}, {garantia_anos}, {whatsapp}. La barra de anuncios se cambia con cambiar_anuncios.",
      };
    },
  }),
];

/* --------------------------------- secciones --------------------------------- */

const editarSeccion = defineWrite({
  name: "editar_seccion",
  description:
    "PROPONE cambiar textos, botones o fotos de una sección de la portada (hero, banner, beneficios, filas de productos, instagram, etc.). `cambios` se mezcla sobre los datos actuales (mismas claves que devuelve ver_contenido_sitio; las listas se reemplazan completas). Fotos: usa URLs de adjuntos del chat en {src, alt, focal}. Al confirmar se guarda y se ve en la tienda (como Guardar en Personalizar tienda). publicar=false solo si el usuario pide dejarlo como borrador.",
  schema: z.object({
    seccion: z.string().trim().min(1).max(40).describe("id, prefijo de 8 caracteres o posición (1 = primera)"),
    cambios: z.record(z.string(), z.unknown()).describe("Campos a cambiar, p. ej. {\"title\": \"Nuevo título\", \"image\": {\"src\": \"…\", \"alt\": \"…\", \"focal\": \"\"}}"),
    publicar: z.boolean().optional(),
  }),
  payload: z.object({ id: z.string().uuid(), data: z.record(z.string(), z.unknown()), publicar: z.boolean() }),
  prepare: async ({ seccion, cambios, publicar }) => {
    const { sections } = await adminLoadContent("home");
    const s = findSection(sections, seccion);
    if (!s || !isType(s.type)) return { error: `No encontré la sección "${seccion}". Usa ver_contenido_sitio.` };
    const before = obj(s.draft ?? s.data);
    const next = { ...before, ...cambios };
    const parsed = parseSectionData(s.type, next);
    if (!parsed.success) return { error: `Los cambios no son válidos: ${Object.entries(issuesByPath(parsed.error)).slice(0, 5).map(([k, v]) => `${k}: ${v}`).join("; ")}` };
    const rows = Object.keys(cambios).map((k) => ({ label: k, before: short(before[k]), after: short(obj(parsed.data)[k]) }));
    const preview: PreviewBlock[] = [{ kind: "fields", title: label(s), rows }];
    const img = obj(obj(parsed.data).image).src;
    if (typeof img === "string" && "image" in cambios) preview.push({ kind: "images", title: "Foto nueva", urls: [img] });
    const live = publicar !== false;
    preview.push({ kind: "note", tone: live ? "warn" : "info", text: live ? "Se verá en la tienda al confirmar." : "Quedará como borrador en Personalizar tienda (aún no se ve en la tienda)." });
    return { summary: `${live ? "Cambiar" : "Borrador:"} "${label(s)}"`, preview, payload: { id: s.id, data: parsed.data as Record<string, unknown>, publicar: live } };
  },
  execute: async ({ id, data, publicar }) => {
    const saved = await saveSectionDraft(id, data);
    if (!saved.ok || !publicar) return toExec(saved);
    return toExec(await publishSection(id));
  },
});

const publicarSeccion = defineWrite({
  name: "publicar_o_descartar_borrador",
  description: "PROPONE publicar (o descartar) el borrador pendiente de una sección de la portada. El usuario debe confirmar.",
  schema: z.object({ seccion: z.string().trim().min(1).max(40), accion: z.enum(["publicar", "descartar"]) }),
  payload: z.object({ id: z.string().uuid(), accion: z.enum(["publicar", "descartar"]) }),
  prepare: async ({ seccion, accion }) => {
    const { sections } = await adminLoadContent("home");
    const s = findSection(sections, seccion);
    if (!s) return { error: `No encontré la sección "${seccion}".` };
    if (!s.pending) return { error: "Esa sección no tiene cambios pendientes." };
    return { summary: `${accion === "publicar" ? "Publicar" : "Descartar"} el borrador de "${label(s)}"`, preview: [{ kind: "note", tone: accion === "publicar" ? "warn" : "info", text: accion === "publicar" ? "Se verá en la tienda al confirmar." : "Se vuelve a lo publicado." }], payload: { id: s.id, accion } };
  },
  execute: async ({ id, accion }) => toExec(accion === "publicar" ? await publishSection(id) : await discardSectionDraft(id)),
});

const visibilidadSeccion = defineWrite({
  name: "mostrar_ocultar_seccion",
  description: "PROPONE mostrar u ocultar una sección de la portada. Al confirmar se ve en la tienda.",
  schema: z.object({ seccion: z.string().trim().min(1).max(40), visible: z.boolean() }),
  payload: z.object({ id: z.string().uuid(), visible: z.boolean() }),
  prepare: async ({ seccion, visible }) => {
    const { sections } = await adminLoadContent("home");
    const s = findSection(sections, seccion);
    if (!s) return { error: `No encontré la sección "${seccion}".` };
    if (s.visible === visible) return { error: `La sección ya está ${visible ? "visible" : "oculta"}.` };
    return { summary: `${visible ? "Mostrar" : "Ocultar"} "${label(s)}" en la portada`, preview: [{ kind: "fields", rows: [{ label: label(s), before: s.visible ? "Visible" : "Oculta", after: visible ? "Visible" : "Oculta" }] }, { kind: "note", tone: "warn", text: "Se verá en la tienda al confirmar." }], payload: { id: s.id, visible } };
  },
  execute: async ({ id, visible }) => {
    const r = await setSectionVisible(id, visible);
    return toExec(r.ok ? await publishSection(id) : r);
  },
});

const ordenarSecciones = defineWrite({
  name: "ordenar_secciones",
  description: "PROPONE un nuevo orden de las secciones de la portada; al confirmar se ve en la tienda. `orden` = lista de posiciones actuales (1 = primera) en el orden nuevo; debe incluirlas todas.",
  schema: z.object({ orden: z.array(z.number().int().min(1).max(60)).min(1).max(60) }),
  payload: z.object({ ids: z.array(z.string().uuid()).min(1) }),
  prepare: async ({ orden }) => {
    const { sections } = await adminLoadContent("home");
    if (orden.length !== sections.length || new Set(orden).size !== orden.length || orden.some((n) => n > sections.length)) return { error: `Indica las ${sections.length} posiciones, sin repetir.` };
    const next = orden.map((n) => sections[n - 1]);
    return {
      summary: "Reordenar la portada",
      preview: [{ kind: "table", columns: ["#", "Antes", "Después"], rows: sections.map((s, i) => [String(i + 1), label(s), label(next[i])]) }],
      payload: { ids: next.map((s) => s.id) },
    };
  },
  execute: async ({ ids }) => {
    const r = await reorderSections(ids);
    return toExec(r.ok ? await publishSections(ids) : r);
  },
});

/* ----------------------------------- menús ----------------------------------- */

const editarMenu = defineWrite({
  name: "editar_menu",
  description: "PROPONE reemplazar los enlaces de un menú (header, mobile, footer_1, footer_2, footer_3). Al confirmar se ve en la tienda; publicar=false solo si el usuario pide dejarlo como borrador.",
  schema: z.object({
    menu: z.enum(MENU_KEYS),
    titulo: z.string().trim().max(40).optional(),
    enlaces: z.array(z.object({ texto: z.string().trim().min(1).max(40), destino: z.string().trim().min(1).max(500), destacado: z.boolean().optional() })).max(14),
    publicar: z.boolean().optional(),
  }),
  payload: z.object({ key: z.enum(MENU_KEYS), data: z.object({ title: z.string(), items: z.array(z.object({ label: z.string(), href: z.string(), highlight: z.boolean() })) }), publicar: z.boolean() }),
  prepare: async ({ menu, titulo, enlaces, publicar }) => {
    const { menus } = await adminLoadContent("home");
    const cur = menus.find((m) => m.key === menu);
    if (!cur) return { error: "Menú no encontrado." };
    const before = cur.draft ?? cur.published;
    const data = { title: titulo ?? before.title, items: enlaces.map((e) => ({ label: e.texto, href: e.destino, highlight: e.destacado ?? false })) };
    const live = publicar !== false;
    return {
      summary: `${live ? "Cambiar" : "Borrador:"} ${MENU_LABEL[menu]} (${data.items.length} enlaces)`,
      preview: [
        { kind: "table", title: "Antes", columns: ["Texto", "Destino"], rows: before.items.map((i) => [i.label, i.href]) },
        { kind: "table", title: "Después", columns: ["Texto", "Destino"], rows: data.items.map((i) => [i.label + (i.highlight ? " ★" : ""), i.href]) },
      ],
      payload: { key: menu, data, publicar: live },
    };
  },
  execute: async ({ key, data, publicar }) => {
    const saved = await saveMenuDraft(key, data);
    if (!saved.ok || !publicar) return toExec(saved);
    return toExec(await publishMenu(key));
  },
});

/* ------------------------------------ FAQ ------------------------------------ */

const editarFaq = defineWrite({
  name: "editar_pregunta_frecuente",
  description: "PROPONE crear, editar o eliminar una pregunta frecuente (se publica al confirmar). Sin id = nueva. Las respuestas admiten [enlaces](/ruta) y variables como {envio_gratis_desde}.",
  schema: z.object({
    id: z.string().uuid().optional(),
    pregunta: z.string().trim().max(200).optional(),
    respuesta: z.string().trim().max(2000).optional(),
    ubicaciones: z.array(z.enum(FAQ_PLACEMENTS)).max(3).optional(),
    visible: z.boolean().optional(),
    eliminar: z.boolean().optional(),
  }),
  payload: z.object({ id: z.string().uuid().nullable(), eliminar: z.boolean(), input: z.object({ question: z.string(), answer: z.string(), placements: z.array(z.enum(FAQ_PLACEMENTS)), visible: z.boolean() }) }),
  prepare: async (a) => {
    const { faqs } = await adminLoadContent("home");
    const cur = a.id ? faqs.find((f) => f.id === a.id) : null;
    if (a.id && !cur) return { error: "No encontré esa pregunta." };
    if (a.eliminar) {
      if (!cur) return { error: "Indica el id de la pregunta a eliminar." };
      return { summary: `Eliminar la pregunta "${clip(cur.question, 80)}"`, preview: [{ kind: "note", tone: "warn", text: "Se puede recuperar desde el Historial." }], payload: { id: cur.id, eliminar: true, input: { question: cur.question, answer: cur.answer, placements: cur.placements, visible: cur.visible } } };
    }
    const input = { question: a.pregunta ?? cur?.question ?? "", answer: a.respuesta ?? cur?.answer ?? "", placements: a.ubicaciones ?? cur?.placements ?? ["home" as const], visible: a.visible ?? cur?.visible ?? true };
    if (!input.question || !input.answer) return { error: "Faltan la pregunta o la respuesta." };
    return {
      summary: cur ? `Editar la pregunta "${clip(cur.question, 60)}"` : "Agregar una pregunta frecuente",
      preview: [{ kind: "fields", rows: [
        { label: "Pregunta", before: cur?.question ?? null, after: input.question },
        { label: "Respuesta", before: cur ? clip(cur.answer, 200) : null, after: clip(input.answer, 200) ?? "" },
        { label: "Visible", before: cur ? (cur.visible ? "Sí" : "No") : null, after: input.visible ? "Sí" : "No" },
      ] }],
      payload: { id: cur?.id ?? null, eliminar: false, input },
    };
  },
  execute: async ({ id, eliminar, input }) => (eliminar && id ? toExec(await deleteFaq(id)) : toExec(await saveFaq(id, input))),
});

/* ------------------------------ contacto y redes ------------------------------ */

const editarContacto = defineWrite({
  name: "editar_contacto",
  description: "PROPONE cambiar datos de contacto y redes del sitio (WhatsApp, teléfono visible, horario, correo, dirección, Instagram, TikTok, Facebook). Se publican al confirmar y se reflejan en footer, menú, /contacto, preguntas frecuentes y correos.",
  schema: z.object({
    whatsapp: z.string().trim().max(20).optional().describe("Solo números con 56, p. ej. 56912345678"),
    telefono_visible: z.string().trim().max(30).optional(),
    horario: z.string().trim().max(80).optional(),
    correo: z.string().trim().max(120).optional(),
    direccion: z.string().trim().max(200).optional(),
    instagram: z.string().trim().max(200).optional(),
    usuario_instagram: z.string().trim().max(40).optional(),
    tiktok: z.string().trim().max(200).optional(),
    facebook: z.string().trim().max(200).optional(),
  }),
  payload: z.object({ contact: z.record(z.string(), z.unknown()).nullable(), socials: z.record(z.string(), z.unknown()).nullable() }),
  prepare: async (a) => {
    const { settings } = await adminLoadContent("home");
    const contact = { ...settings.contact, ...(a.whatsapp !== undefined && { whatsapp: a.whatsapp }), ...(a.telefono_visible !== undefined && { phone_display: a.telefono_visible }), ...(a.horario !== undefined && { hours: a.horario }), ...(a.correo !== undefined && { email: a.correo }), ...(a.direccion !== undefined && { address: a.direccion }) };
    const socials = { ...settings.socials, ...(a.instagram !== undefined && { instagram: a.instagram }), ...(a.usuario_instagram !== undefined && { instagram_handle: a.usuario_instagram }), ...(a.tiktok !== undefined && { tiktok: a.tiktok }), ...(a.facebook !== undefined && { facebook: a.facebook }) };
    const rows: Array<{ label: string; before?: string | null; after: string }> = [];
    for (const [k, v] of Object.entries(contact)) if (settings.contact[k as keyof typeof settings.contact] !== v) rows.push({ label: k, before: String(settings.contact[k as keyof typeof settings.contact]), after: String(v) });
    for (const [k, v] of Object.entries(socials)) if (settings.socials[k as keyof typeof settings.socials] !== v) rows.push({ label: k, before: String(settings.socials[k as keyof typeof settings.socials]), after: String(v) });
    if (!rows.length) return { error: "No hay cambios." };
    const contactChanged = JSON.stringify(contact) !== JSON.stringify(settings.contact);
    const socialsChanged = JSON.stringify(socials) !== JSON.stringify(settings.socials);
    return { summary: "Cambiar datos de contacto del sitio", preview: [{ kind: "fields", rows }], payload: { contact: contactChanged ? contact : null, socials: socialsChanged ? socials : null } };
  },
  execute: async ({ contact, socials }) => {
    if (contact) {
      const r = await saveSiteSettings("contact", contact);
      if (!r.ok) return toExec(r);
    }
    if (socials) return toExec(await saveSiteSettings("socials", socials));
    return { ok: true, message: "Contacto actualizado." };
  },
});

export const cmsWriteTools = [editarSeccion, publicarSeccion, visibilidadSeccion, ordenarSecciones, editarMenu, editarFaq, editarContacto];
