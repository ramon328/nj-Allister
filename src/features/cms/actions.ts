"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import sharp from "sharp";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { assertAdmin, type SessionProfile } from "@/lib/auth/session";
import { publicEnv } from "@/lib/env";
import type { Json, SiteSectionRow, SiteSettingsRow } from "@/lib/supabase/database.types";
import { DEFAULT_SECTIONS, fallbackSections } from "./defaults";
import { adminLoadEditor, adminLoadGlobals, adminLoadMenus, type AdminMenu, type EditorGlobals, type EditorSection, type PublishState } from "./queries";
import {
  CMS_PAGE_KEYS,
  MENU_KEYS,
  MENU_LABEL,
  SECTION_LABEL,
  SECTION_TYPES,
  SETTINGS_GROUPS,
  SOCIAL_REELS_TEMPLATE,
  faqSchema,
  issuesByPath,
  menuDataSchema,
  parseSectionData,
  settingsGroupSchemas,
  windowSchema,
  type CmsResult,
  type FaqInput,
  type MenuKey,
  type SectionType,
  type SettingsGroup,
} from "./schemas";
import { CMS_TAGS, type CmsTag } from "./tags";

/* Acciones del CMS. Todas: admin verificado en el servidor (y RLS is_admin() en la BD),
   datos validados con Zod, historial antes de sobrescribir lo publicado e invalidación de caché.
   Se usan desde /admin/contenido y desde el asistente (route handler), por eso invalidan con
   revalidateTag(tag, { expire: 0 }) (updateTag solo funciona dentro de Server Actions). */

const uuid = z.string().uuid();
const ok = <T,>(message: string, data?: T): CmsResult<T> => ({ ok: true, message, data });
const fail = (message: string, fieldErrors?: Record<string, string>): CmsResult<never> => ({ ok: false, message, fieldErrors });

async function guard(): Promise<SessionProfile | null> {
  try {
    return await assertAdmin();
  } catch {
    return null;
  }
}
const FORBIDDEN = "No tienes permiso para editar el contenido del sitio.";

/** Invalida la caché pública: el próximo visitante ve lo publicado (sin servir contenido viejo). */
function bust(tags: CmsTag[], layout = false) {
  for (const t of tags) revalidateTag(t, { expire: 0 });
  if (layout) revalidatePath("/", "layout");
  else revalidatePath("/");
  revalidatePath("/admin/contenido");
}

async function snapshot(me: SessionProfile, entity: "section" | "menu" | "faq" | "settings", entityId: string, data: Json, note: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("site_revisions").insert({ entity, entity_id: entityId, data, note: note.slice(0, 200), created_by: me.id });
  if (error) console.error("[cms] revisión", error.message);
}

const dbError = (e: { message: string }) => {
  console.error("[cms]", e.message);
  return fail("No se pudo guardar. Intenta de nuevo.");
};

/* ------------------------------- secciones ------------------------------- */

const isSectionType = (t: string): t is SectionType => (SECTION_TYPES as readonly string[]).includes(t);

const SECTION_COLS = "id, page, type, position, visible, starts_at, ends_at, data, draft, draft_visible, draft_position, draft_deleted, published_at" as const;
type FullRow = Pick<SiteSectionRow, "id" | "page" | "type" | "position" | "visible" | "starts_at" | "ends_at" | "data" | "draft" | "draft_visible" | "draft_position" | "draft_deleted" | "published_at">;

async function loadSection(id: string): Promise<FullRow | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("site_sections").select(SECTION_COLS).eq("id", id).maybeSingle();
  return data;
}

const toEditorSection = (r: FullRow & { type: SectionType }): EditorSection => ({
  id: r.id,
  type: r.type,
  data: r.draft ?? r.data,
  visible: r.draft_visible ?? r.visible,
  deleted: r.draft_deleted,
  isNew: r.published_at === null,
  starts_at: r.starts_at,
  ends_at: r.ends_at,
  published: r.published_at === null ? null : { data: r.data, visible: r.visible, position: r.position },
});

/** ¿La fila tiene algo sin publicar? (contenido, visibilidad, orden, eliminación o es nueva). */
const hasPending = (r: FullRow) =>
  r.draft !== null || r.draft_deleted || r.published_at === null || (r.draft_visible !== null && r.draft_visible !== r.visible) || (r.draft_position !== null && r.draft_position !== r.position);

/** Sube el contador de publicaciones (aviso de conflicto entre admins). Devuelve la versión nueva. */
async function bumpVersion(me: SessionProfile): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase.from("site_settings").select("publish_version").eq("id", 1).maybeSingle();
  const version = (data?.publish_version ?? 0) + 1;
  const { error } = await supabase.from("site_settings").update({ publish_version: version, published_at: new Date().toISOString(), published_by: me.id, updated_by: me.id }).eq("id", 1);
  if (error) console.error("[cms] versión", error.message);
  return version;
}

/**
 * Guarda el borrador del contenido (no cambia lo publicado). Lo usa el autoguardado del editor.
 * Con `type` (el editor ya lo sabe) se ahorra leer la fila: se valida con ese esquema y el UPDATE
 * filtra también por tipo, así que un tipo equivocado no escribe nada.
 */
export async function saveSectionDraft(id: string, data: unknown, type?: string): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success) return fail("Sección inválida.");
  const sectionType = type !== undefined ? type : (await loadSection(id))?.type;
  if (!sectionType || !isSectionType(sectionType)) return fail("La sección ya no existe.");
  const parsed = parseSectionData(sectionType, data);
  if (!parsed.success) return fail("Revisa los campos marcados.", issuesByPath(parsed.error));
  const supabase = await createClient();
  const { data: rows, error } = await supabase.from("site_sections").update({ draft: parsed.data as Json, updated_by: me.id }).eq("id", id).eq("type", sectionType).select("id");
  if (error) return dbError(error);
  if (!rows.length) return fail("La sección ya no existe.");
  return ok("Borrador guardado. Aún no se ve en la tienda.");
}

/** Publica TODO el borrador de una fila: contenido, visibilidad, orden y eliminación. */
async function publishRow(me: SessionProfile, row: FullRow): Promise<CmsResult> {
  const supabase = await createClient();
  if (row.draft_deleted) {
    if (row.published_at) await snapshot(me, "section", row.id, { ...row, draft: row.draft ?? null } as unknown as Json, "Antes de eliminar");
    const { error } = await supabase.from("site_sections").delete().eq("id", row.id);
    return error ? dbError(error) : ok("Sección eliminada.");
  }
  if (!isSectionType(row.type)) return fail("Tipo de sección desconocido.");
  let data = row.data;
  if (row.draft) {
    const parsed = parseSectionData(row.type, row.draft);
    if (!parsed.success) return fail(`“${SECTION_LABEL[row.type]}” tiene campos con errores: ábrela y corrígelos.`, issuesByPath(parsed.error));
    data = parsed.data as Json;
    if (row.published_at) await snapshot(me, "section", row.id, row.data, "Antes de publicar");
  }
  const { error } = await supabase
    .from("site_sections")
    .update({
      data,
      visible: row.draft_visible ?? row.visible,
      position: row.draft_position ?? row.position,
      draft: null,
      draft_visible: null,
      draft_position: null,
      published_at: new Date().toISOString(),
      updated_by: me.id,
    })
    .eq("id", row.id);
  return error ? dbError(error) : ok("Publicado.");
}

/** Publica el borrador de UNA sección (lo usa el asistente) e invalida la caché del sitio. */
export async function publishSection(id: string): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success) return fail("Sección inválida.");
  const row = await loadSection(id);
  if (!row || !isSectionType(row.type)) return fail("La sección ya no existe.");
  if (!hasPending(row)) return fail("No hay cambios sin publicar.");
  const r = await publishRow(me, row);
  if (!r.ok) return r;
  await bumpVersion(me);
  bust([CMS_TAGS.sections], true);
  return ok("Publicado. Ya se ve en la tienda.");
}

/** Vuelve la sección a lo publicado. Si nunca se publicó, se borra. */
export async function discardSectionDraft(id: string): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success) return fail("Sección inválida.");
  const row = await loadSection(id);
  if (!row) return fail("La sección ya no existe.");
  const supabase = await createClient();
  const { error } = row.published_at
    ? await supabase.from("site_sections").update({ draft: null, draft_visible: null, draft_position: null, draft_deleted: false, updated_by: me.id }).eq("id", id)
    : await supabase.from("site_sections").delete().eq("id", id);
  if (error) return dbError(error);
  return ok("Borrador descartado.");
}

/** Mostrar u ocultar, como BORRADOR (se ve en la tienda al publicar). */
export async function setSectionVisible(id: string, visible: boolean): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success || typeof visible !== "boolean") return fail("Datos inválidos.");
  const supabase = await createClient();
  const { error } = await supabase.from("site_sections").update({ draft_visible: visible, updated_by: me.id }).eq("id", id);
  if (error) return dbError(error);
  return ok(visible ? "Sección visible (borrador)." : "Sección oculta (borrador).");
}

/** Eliminar (o recuperar) como BORRADOR: se borra de verdad al publicar. */
export async function setSectionDeleted(id: string, deleted: boolean): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success || typeof deleted !== "boolean") return fail("Datos inválidos.");
  const supabase = await createClient();
  const { error } = await supabase.from("site_sections").update({ draft_deleted: deleted, updated_by: me.id }).eq("id", id);
  if (error) return dbError(error);
  return ok(deleted ? "Sección eliminada (se aplica al publicar)." : "Sección recuperada.");
}

/** Programación (desde/hasta). Se aplica al guardar: es una regla de cuándo mostrar, no contenido. */
export async function setSectionWindow(id: string, win: { starts_at: string; ends_at: string }): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success) return fail("Sección inválida.");
  const parsed = windowSchema.safeParse(win);
  if (!parsed.success) return fail("Revisa las fechas.", issuesByPath(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase
    .from("site_sections")
    .update({ starts_at: parsed.data.starts_at || null, ends_at: parsed.data.ends_at || null, updated_by: me.id })
    .eq("id", id);
  if (error) return dbError(error);
  bust([CMS_TAGS.sections], true);
  return ok(parsed.data.starts_at || parsed.data.ends_at ? "Programación guardada." : "Sin programación: se muestra siempre.");
}

/** Nuevo orden como BORRADOR: lista completa de ids de la página, de arriba a abajo. */
export async function reorderSections(ids: string[]): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  const parsed = z.array(uuid).min(1).max(60).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return fail("Orden inválido.");
  const supabase = await createClient();
  const results = await Promise.all(parsed.data.map((id, i) => supabase.from("site_sections").update({ draft_position: (i + 1) * 10, updated_by: me.id }).eq("id", id)));
  const error = results.find((r) => r.error)?.error;
  if (error) return dbError(error);
  return ok("Orden actualizado (borrador).");
}

function templateFor(type: SectionType, page: string): Json {
  if (type === "prose") return (fallbackSections(page).find((s) => s.type === "prose")?.data ?? { eyebrow: "", title: "Título", title_em: "", body: "Escribe aquí el texto.\n\n## Un subtítulo\n\nMás texto.", image: { src: "", alt: "", focal: "" } }) as Json;
  if (type === "social_reels") return { ...SOCIAL_REELS_TEMPLATE } as Json;
  if (type === "product_row") return { ...(DEFAULT_SECTIONS.find((s) => s.type === "product_row" && s.data.source === "ofertas")?.data ?? {}), anchor: "" } as Json;
  const seeded = DEFAULT_SECTIONS.find((s) => s.type === type);
  if (seeded) return seeded.data as Json;
  return { title: "Título", title_em: "", body: "Escribe aquí el texto." };
}

const pageSchema = z.enum(CMS_PAGE_KEYS);

async function insertSection(me: SessionProfile, page: string, type: SectionType, data: Json): Promise<CmsResult<EditorSection>> {
  const supabase = await createClient();
  const { data: last } = await supabase.from("site_sections").select("position, draft_position").eq("page", page).order("position", { ascending: false }).limit(20);
  const max = Math.max(0, ...(last ?? []).map((r) => Math.max(r.position, r.draft_position ?? 0)));
  const { data: row, error } = await supabase
    .from("site_sections")
    .insert({ page, type, position: max + 10, draft_position: max + 10, visible: false, draft_visible: true, published_at: null, data, updated_by: me.id })
    .select(SECTION_COLS)
    .single();
  if (error) return dbError(error);
  return ok("Sección agregada. Se verá en la tienda al publicar.", toEditorSection({ ...row, type }));
}

/** Agrega una sección al final de la página. En la tienda no aparece hasta publicar. */
export async function addSection(type: string, page: string): Promise<CmsResult<EditorSection>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!isSectionType(type) || !pageSchema.safeParse(page).success) return fail("Tipo inválido.");
  return insertSection(me, page, type, templateFor(type, page));
}

/** Copia una sección (con su borrador) al final de la página; el editor la ubica junto a la original. */
export async function duplicateSection(id: string): Promise<CmsResult<EditorSection>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success) return fail("Sección inválida.");
  const row = await loadSection(id);
  if (!row || !isSectionType(row.type)) return fail("La sección ya no existe.");
  const r = await insertSection(me, row.page, row.type, row.draft ?? row.data);
  return r.ok ? ok("Sección duplicada.", r.data) : r;
}

/* ------------------------------- páginas (editor) ------------------------------- */

/** Estado del editor para recargar (después de publicar o si el asistente cambió algo). */
export async function loadEditorState(page: string): Promise<CmsResult<{ sections: EditorSection[]; publish: PublishState; menus: AdminMenu[]; globals: EditorGlobals }>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!pageSchema.safeParse(page).success) return fail("Página inválida.");
  try {
    const [state, menus, globals] = await Promise.all([adminLoadEditor(page), adminLoadMenus(), adminLoadGlobals()]);
    return ok("", { ...state, menus, globals });
  } catch (e) {
    return dbError({ message: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * Publica todo lo pendiente de una página y de los menús (encabezado y pie), con historial.
 * Si otro admin publicó después de `expectedVersion` y no viene `force`, devuelve `conflict` sin tocar nada.
 */
export async function publishPage(page: string, expectedVersion: number, force = false): Promise<CmsResult<{ version: number }>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!pageSchema.safeParse(page).success || !Number.isInteger(expectedVersion) || expectedVersion < 0) return fail("Datos inválidos.");
  const supabase = await createClient();
  const { data: st } = await supabase.from("site_settings").select("publish_version, published_at, published_by").eq("id", 1).maybeSingle();
  if (st && st.publish_version !== expectedVersion && !force) {
    const { data: who } = st.published_by ? await supabase.from("profiles").select("email").eq("id", st.published_by).maybeSingle() : { data: null };
    return { ok: false, message: "Otro administrador publicó cambios mientras editabas.", conflict: { at: st.published_at ?? "", by: who?.email ?? "otro administrador" } };
  }

  const [{ data: rows, error: rowsError }, { data: menus, error: menusError }] = await Promise.all([
    supabase.from("site_sections").select(SECTION_COLS).eq("page", page),
    supabase.from("site_menus").select("key, title, items, draft").not("draft", "is", null),
  ]);
  if (rowsError || menusError) return dbError((rowsError ?? menusError)!);
  const pending = rows.filter(hasPending);
  // Todo se valida antes de escribir: o se publica la página completa o nada.
  for (const r of pending) {
    if (r.draft_deleted || !r.draft || !isSectionType(r.type)) continue;
    const parsed = parseSectionData(r.type, r.draft);
    if (!parsed.success) return fail(`“${SECTION_LABEL[r.type]}” tiene campos con errores: ábrela y corrígelos.`, issuesByPath(parsed.error));
  }
  const menuPlans: Array<{ key: string; data: z.infer<typeof menuDataSchema>; prev: Json }> = [];
  for (const m of menus) {
    const parsed = menuDataSchema.safeParse(m.draft);
    if (!parsed.success) return fail(`El menú “${MENU_LABEL[m.key as MenuKey] ?? m.key}” tiene errores.`);
    menuPlans.push({ key: m.key, data: parsed.data, prev: { title: m.title, items: m.items } });
  }
  const globals = await planGlobals();
  if (!globals.ok) return globals;
  const globalPlan = globals.data!;
  if (!pending.length && !menuPlans.length && !globalPlan.count) return fail("No hay cambios sin publicar.");

  for (const r of pending) {
    const res = await publishRow(me, r);
    if (!res.ok) return res;
  }
  for (const m of menuPlans) {
    await snapshot(me, "menu", m.key, m.prev, "Antes de publicar");
    const { error } = await supabase.from("site_menus").update({ title: m.data.title, items: m.data.items as Json, draft: null, updated_by: me.id }).eq("key", m.key);
    if (error) return dbError(error);
  }
  const g = await globalPlan.apply(me);
  if (!g.ok) return g;
  const version = await bumpVersion(me);
  bust([CMS_TAGS.sections, CMS_TAGS.menus, CMS_TAGS.settings, CMS_TAGS.faqs], true);
  const n = pending.length + menuPlans.length + globalPlan.count;
  return ok(`Publicado: ${n} ${n === 1 ? "cambio" : "cambios"}. Ya se ve en la tienda.`, { version });
}

/** Descarta todo lo pendiente de una página y de los menús: vuelve a lo publicado. */
export async function discardPage(page: string): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!pageSchema.safeParse(page).success) return fail("Página inválida.");
  const supabase = await createClient();
  const [created, reverted, menus] = await Promise.all([
    supabase.from("site_sections").delete().eq("page", page).is("published_at", null),
    supabase.from("site_sections").update({ draft: null, draft_visible: null, draft_position: null, draft_deleted: false, updated_by: me.id }).eq("page", page).not("published_at", "is", null),
    supabase.from("site_menus").update({ draft: null, updated_by: me.id }).not("draft", "is", null),
  ]);
  const [drafts, newFaqs, faqs] = await Promise.all([
    supabase.from("site_drafts").delete().in("key", ["settings", "announcement"]),
    supabase.from("site_faqs").delete().is("published_at", null),
    supabase.from("site_faqs").update({ draft: null, draft_position: null, draft_deleted: false, updated_by: me.id }).not("published_at", "is", null),
  ]);
  const error = created.error ?? reverted.error ?? menus.error ?? drafts.error ?? newFaqs.error ?? faqs.error;
  if (error) return dbError(error);
  return ok("Cambios descartados: el editor volvió a lo publicado.");
}

/* ------------------- ajustes, anuncios y preguntas en borrador (editor) ------------------- */

async function writeDraft(me: SessionProfile, key: "settings" | "announcement", data: Json) {
  const supabase = await createClient();
  return supabase.from("site_drafts").upsert({ key, data, updated_by: me.id }, { onConflict: "key" });
}

/** Guarda un grupo de ajustes (marca, contacto, redes, políticas o SEO) como BORRADOR. */
export async function saveSettingsDraft(group: SettingsGroup, input: unknown): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!(SETTINGS_GROUPS as readonly string[]).includes(group)) return fail("Grupo inválido.");
  const parsed = settingsGroupSchemas[group].safeParse(input);
  if (!parsed.success) return fail("Revisa los campos marcados.", issuesByPath(parsed.error));
  const supabase = await createClient();
  const { data: cur } = await supabase.from("site_drafts").select("data").eq("key", "settings").maybeSingle();
  const base = cur?.data && typeof cur.data === "object" && !Array.isArray(cur.data) ? (cur.data as Record<string, Json>) : {};
  const { error } = await writeDraft(me, "settings", { ...base, [group]: parsed.data as Json });
  return error ? dbError(error) : ok("Borrador guardado.");
}

const announcementSchema = z.array(z.string().trim().max(140, "Máximo 140 caracteres.")).max(6, "Máximo 6 frases.");

/** Barra de anuncios como BORRADOR (se publica con el botón Publicar). */
export async function saveAnnouncementDraft(lines: unknown): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  const parsed = announcementSchema.safeParse(lines);
  if (!parsed.success) return fail("Revisa las frases.", issuesByPath(parsed.error));
  const { error } = await writeDraft(me, "announcement", { lines: parsed.data.filter(Boolean) });
  return error ? dbError(error) : ok("Borrador guardado.");
}

/** Nueva pregunta frecuente: oculta en la tienda hasta publicar. */
export async function addFaqDraft(): Promise<CmsResult<{ id: string }>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  const supabase = await createClient();
  const { data: last } = await supabase.from("site_faqs").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const position = (last?.position ?? 0) + 10;
  const draft = { question: "¿Nueva pregunta?", answer: "Escribe aquí la respuesta.", placements: ["home"], visible: true };
  const { data, error } = await supabase
    .from("site_faqs")
    .insert({ question: draft.question, answer: draft.answer, placements: draft.placements, visible: false, position, draft_position: position, draft, published_at: null, updated_by: me.id })
    .select("id")
    .single();
  return error ? dbError(error) : ok("Pregunta agregada (borrador).", { id: data.id });
}

export async function saveFaqDraft(id: string, input: unknown): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success) return fail("Pregunta inválida.");
  const parsed = faqSchema.safeParse(input);
  if (!parsed.success) return fail("Revisa los campos marcados.", issuesByPath(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase.from("site_faqs").update({ draft: parsed.data as Json, updated_by: me.id }).eq("id", id);
  return error ? dbError(error) : ok("Borrador guardado.");
}

export async function setFaqDeleted(id: string, deleted: boolean): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success || typeof deleted !== "boolean") return fail("Datos inválidos.");
  const supabase = await createClient();
  const { error } = await supabase.from("site_faqs").update({ draft_deleted: deleted, updated_by: me.id }).eq("id", id);
  return error ? dbError(error) : ok(deleted ? "Pregunta eliminada (borrador)." : "Pregunta recuperada.");
}

export async function reorderFaqsDraft(ids: string[]): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  const parsed = z.array(uuid).min(1).max(100).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return fail("Orden inválido.");
  const supabase = await createClient();
  const results = await Promise.all(parsed.data.map((id, i) => supabase.from("site_faqs").update({ draft_position: (i + 1) * 10, updated_by: me.id }).eq("id", id)));
  const error = results.find((r) => r.error)?.error;
  return error ? dbError(error) : ok("Orden guardado (borrador).");
}

type GlobalPlan = { count: number; apply: (me: SessionProfile) => Promise<CmsResult> };

/** Valida los borradores globales y devuelve cómo aplicarlos (Publicar). */
async function planGlobals(): Promise<CmsResult<GlobalPlan>> {
  const supabase = await createClient();
  const [drafts, faqs] = await Promise.all([
    supabase.from("site_drafts").select("key, data"),
    supabase.from("site_faqs").select("id, question, answer, placements, position, visible, draft, draft_position, draft_deleted, published_at"),
  ]);
  if (drafts.error || faqs.error) return dbError((drafts.error ?? faqs.error)!);
  const settingsDraft = (drafts.data.find((d) => d.key === "settings")?.data ?? null) as Record<string, unknown> | null;
  const announcementDraft = (drafts.data.find((d) => d.key === "announcement")?.data ?? null) as { lines?: unknown } | null;

  const groups: Array<{ group: SettingsGroup; data: Json }> = [];
  for (const g of SETTINGS_GROUPS) {
    if (!settingsDraft || !(g in settingsDraft)) continue;
    const parsed = settingsGroupSchemas[g].safeParse(settingsDraft[g]);
    if (!parsed.success) return fail("Revisa Marca, contacto, políticas o SEO: hay campos con errores.", issuesByPath(parsed.error));
    groups.push({ group: g, data: parsed.data as Json });
  }
  let lines: string[] | null = null;
  if (announcementDraft) {
    const parsed = announcementSchema.safeParse(announcementDraft.lines ?? []);
    if (!parsed.success) return fail("Revisa la barra de anuncios.");
    lines = parsed.data.filter(Boolean);
  }
  const faqPlans = faqs.data.filter((f) => f.draft || f.draft_deleted || f.published_at === null || (f.draft_position !== null && f.draft_position !== f.position));
  for (const f of faqPlans) {
    if (f.draft_deleted || !f.draft) continue;
    if (!faqSchema.safeParse(f.draft).success) return fail("Una pregunta frecuente tiene campos vacíos: revísala.");
  }

  const apply = async (me: SessionProfile): Promise<CmsResult> => {
    if (groups.length) {
      const { data: prev } = await supabase.from("site_settings").select("brand, contact, socials, policies, seo").eq("id", 1).maybeSingle();
      const patch: Partial<Pick<SiteSettingsRow, SettingsGroup | "updated_by">> = { updated_by: me.id };
      for (const { group, data } of groups) {
        if (prev) await snapshot(me, "settings", group, (prev as Record<string, Json>)[group] ?? {}, "Antes de publicar");
        patch[group] = data;
      }
      const { error } = await supabase.from("site_settings").update(patch).eq("id", 1);
      if (error) return dbError(error);
    }
    if (lines) {
      const { error } = await supabase.from("shop_settings").update({ announcement: lines }).eq("id", 1);
      if (error) return dbError(error);
    }
    if (groups.length || lines) {
      const { error } = await supabase.from("site_drafts").delete().in("key", ["settings", "announcement"]);
      if (error) return dbError(error);
    }
    for (const f of faqPlans) {
      if (f.draft_deleted) {
        if (f.published_at) await snapshot(me, "faq", f.id, { question: f.question, answer: f.answer, placements: f.placements, position: f.position, visible: f.visible } as Json, "Antes de eliminar");
        const { error } = await supabase.from("site_faqs").delete().eq("id", f.id);
        if (error) return dbError(error);
        continue;
      }
      const d = f.draft ? faqSchema.parse(f.draft) : { question: f.question, answer: f.answer, placements: f.placements as FaqInput["placements"], visible: f.visible };
      if (f.draft && f.published_at) await snapshot(me, "faq", f.id, { question: f.question, answer: f.answer, placements: f.placements, position: f.position, visible: f.visible } as Json, "Antes de publicar");
      const { error } = await supabase
        .from("site_faqs")
        .update({ ...d, position: f.draft_position ?? f.position, draft: null, draft_position: null, published_at: new Date().toISOString(), updated_by: me.id })
        .eq("id", f.id);
      if (error) return dbError(error);
    }
    return ok("");
  };
  return ok("", { count: groups.length + (lines ? 1 : 0) + faqPlans.length, apply });
}

/** Fotos ya subidas al bucket `sitio` (las más nuevas primero) para la biblioteca del selector. */
export async function listSiteImages(): Promise<CmsResult<Array<{ url: string; name: string }>>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  const supabase = await createClient();
  const bucket = supabase.storage.from("sitio");
  const { data: folders, error } = await bucket.list("", { limit: 100, sortBy: { column: "name", order: "desc" } });
  if (error) return dbError(error);
  const months = folders.filter((f) => /^\d{4}-\d{2}$/.test(f.name)).slice(0, 12);
  const lists = await Promise.all(months.map((m) => bucket.list(m.name, { limit: 100, sortBy: { column: "created_at", order: "desc" } })));
  const base = `${publicEnv.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/sitio`;
  const files = lists.flatMap((l, i) => (l.data ?? []).filter((f) => /\.(webp|jpe?g|png)$/i.test(f.name)).map((f) => ({ url: `${base}/${months[i].name}/${f.name}`, name: f.name })));
  return ok("", files.slice(0, 120));
}

/* -------------------------------- menús -------------------------------- */

const menuKey = z.enum(MENU_KEYS);

export async function saveMenuDraft(key: MenuKey, data: unknown): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!menuKey.safeParse(key).success) return fail("Menú inválido.");
  const parsed = menuDataSchema.safeParse(data);
  if (!parsed.success) return fail("Revisa los enlaces marcados.", issuesByPath(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase.from("site_menus").update({ draft: parsed.data as Json, updated_by: me.id }).eq("key", key);
  if (error) return dbError(error);
  return ok("Borrador del menú guardado.");
}

export async function publishMenu(key: MenuKey): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!menuKey.safeParse(key).success) return fail("Menú inválido.");
  const supabase = await createClient();
  const { data: row } = await supabase.from("site_menus").select("title, items, draft").eq("key", key).maybeSingle();
  if (!row) return fail("El menú no existe.");
  if (!row.draft) return fail("No hay cambios sin publicar.");
  const parsed = menuDataSchema.safeParse(row.draft);
  if (!parsed.success) return fail("El borrador tiene errores.", issuesByPath(parsed.error));
  await snapshot(me, "menu", key, { title: row.title, items: row.items }, "Antes de publicar");
  const { error } = await supabase.from("site_menus").update({ title: parsed.data.title, items: parsed.data.items as Json, draft: null, updated_by: me.id }).eq("key", key);
  if (error) return dbError(error);
  await bumpVersion(me);
  bust([CMS_TAGS.menus], true);
  return ok("Menú publicado.");
}

export async function discardMenuDraft(key: MenuKey): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!menuKey.safeParse(key).success) return fail("Menú inválido.");
  const supabase = await createClient();
  const { error } = await supabase.from("site_menus").update({ draft: null, updated_by: me.id }).eq("key", key);
  if (error) return dbError(error);
  return ok("Borrador descartado.");
}

/* --------------------------------- FAQ --------------------------------- */

/** Crea (id null) o edita una pregunta. Se publica al guardar. */
export async function saveFaq(id: string | null, input: unknown): Promise<CmsResult<{ id: string }>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (id !== null && !uuid.safeParse(id).success) return fail("Pregunta inválida.");
  const parsed = faqSchema.safeParse(input);
  if (!parsed.success) return fail("Revisa los campos marcados.", issuesByPath(parsed.error));
  const supabase = await createClient();
  if (id) {
    const { data: prev } = await supabase.from("site_faqs").select("question, answer, placements, position, visible").eq("id", id).maybeSingle();
    if (!prev) return fail("La pregunta ya no existe.");
    await snapshot(me, "faq", id, prev as unknown as Json, "Antes de editar");
    const { error } = await supabase.from("site_faqs").update({ ...parsed.data, updated_by: me.id }).eq("id", id);
    if (error) return dbError(error);
    bust([CMS_TAGS.faqs], true);
    return ok("Pregunta guardada y publicada.", { id });
  }
  const { data: last } = await supabase.from("site_faqs").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabase
    .from("site_faqs")
    .insert({ ...parsed.data, position: (last?.position ?? 0) + 10, published_at: new Date().toISOString(), updated_by: me.id })
    .select("id")
    .single();
  if (error) return dbError(error);
  bust([CMS_TAGS.faqs], true);
  return ok(parsed.data.visible ? "Pregunta agregada y publicada." : "Pregunta agregada (oculta).", { id: data.id });
}

export async function deleteFaq(id: string): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!uuid.safeParse(id).success) return fail("Pregunta inválida.");
  const supabase = await createClient();
  const { data: prev } = await supabase.from("site_faqs").select("question, answer, placements, position, visible").eq("id", id).maybeSingle();
  if (!prev) return fail("La pregunta ya no existe.");
  await snapshot(me, "faq", id, prev as unknown as Json, "Antes de eliminar");
  const { error } = await supabase.from("site_faqs").delete().eq("id", id);
  if (error) return dbError(error);
  bust([CMS_TAGS.faqs], true);
  return ok("Pregunta eliminada. Puedes recuperarla desde el historial.");
}

export async function reorderFaqs(ids: string[]): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  const parsed = z.array(uuid).min(1).max(100).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return fail("Orden inválido.");
  const supabase = await createClient();
  const results = await Promise.all(parsed.data.map((id, i) => supabase.from("site_faqs").update({ position: (i + 1) * 10, updated_by: me.id }).eq("id", id)));
  const error = results.find((r) => r.error)?.error;
  if (error) return dbError(error);
  bust([CMS_TAGS.faqs], true);
  return ok("Orden actualizado.");
}

/* ------------------------------- ajustes ------------------------------- */

/** Guarda un grupo de ajustes (marca, contacto, redes, políticas o SEO). Se publica al guardar. */
export async function saveSiteSettings(group: SettingsGroup, input: unknown): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!(SETTINGS_GROUPS as readonly string[]).includes(group)) return fail("Grupo inválido.");
  const parsed = settingsGroupSchemas[group].safeParse(input);
  if (!parsed.success) return fail("Revisa los campos marcados.", issuesByPath(parsed.error));
  const supabase = await createClient();
  const { data: prev } = await supabase.from("site_settings").select(group).eq("id", 1).maybeSingle();
  if (prev) await snapshot(me, "settings", group, (prev as Record<string, Json>)[group] ?? {}, "Antes de guardar");
  const patch: Partial<Pick<SiteSettingsRow, SettingsGroup | "updated_by">> = { updated_by: me.id };
  patch[group] = parsed.data as Json;
  const { error } = await supabase.from("site_settings").update(patch).eq("id", 1);
  if (error) return dbError(error);
  bust([CMS_TAGS.settings, CMS_TAGS.faqs, CMS_TAGS.sections], true);
  return ok("Guardado y publicado.");
}

/* ------------------------------- historial ------------------------------- */

/**
 * Restaura una versión: secciones y menús vuelven como BORRADOR (revisa y publica);
 * preguntas y ajustes se aplican al tiro (antes se guarda la versión actual).
 */
export async function restoreRevision(revisionId: number): Promise<CmsResult> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  if (!Number.isInteger(revisionId) || revisionId <= 0) return fail("Versión inválida.");
  const supabase = await createClient();
  const { data: rev } = await supabase.from("site_revisions").select("entity, entity_id, data, note").eq("id", revisionId).maybeSingle();
  if (!rev) return fail("La versión no existe.");

  if (rev.entity === "section") {
    const snap = rev.data as Record<string, Json>;
    const row = await loadSection(rev.entity_id);
    if (row && isSectionType(row.type)) {
      const parsed = parseSectionData(row.type, rev.note === "Antes de eliminar" ? snap.data : rev.data);
      if (!parsed.success) return fail("Esa versión ya no es compatible.");
      const { error } = await supabase.from("site_sections").update({ draft: parsed.data as Json, updated_by: me.id }).eq("id", row.id);
      if (error) return dbError(error);
      revalidatePath("/admin/contenido");
      return ok("Versión cargada como borrador: revísala con Vista previa y publica.");
    }
    // Sección eliminada: se recrea oculta con su contenido.
    const type = typeof snap.type === "string" ? snap.type : "";
    if (!isSectionType(type)) return fail("Esa versión ya no es compatible.");
    const parsed = parseSectionData(type, snap.data);
    if (!parsed.success) return fail("Esa versión ya no es compatible.");
    const page = typeof snap.page === "string" && pageSchema.safeParse(snap.page).success ? snap.page : "home";
    const r = await insertSection(me, page, type, parsed.data as Json);
    if (!r.ok) return r;
    revalidatePath("/admin/contenido");
    return ok("Sección recuperada al final de la página como borrador: revísala en el editor y publica.");
  }

  if (rev.entity === "menu") {
    const key = menuKey.safeParse(rev.entity_id);
    const parsed = menuDataSchema.safeParse(rev.data);
    if (!key.success || !parsed.success) return fail("Esa versión ya no es compatible.");
    const { error } = await supabase.from("site_menus").update({ draft: parsed.data as Json, updated_by: me.id }).eq("key", key.data);
    if (error) return dbError(error);
    revalidatePath("/admin/contenido");
    return ok("Versión cargada como borrador del menú: revisa y publica.");
  }

  if (rev.entity === "faq") {
    const parsed = faqSchema.safeParse(rev.data);
    if (!parsed.success) return fail("Esa versión ya no es compatible.");
    const { data: exists } = await supabase.from("site_faqs").select("id").eq("id", rev.entity_id).maybeSingle();
    const r = await saveFaq(exists ? rev.entity_id : null, parsed.data);
    return r.ok ? ok(exists ? "Pregunta restaurada." : "Pregunta recuperada.") : fail(r.message, r.fieldErrors);
  }

  const group = rev.entity_id as SettingsGroup;
  if (!(SETTINGS_GROUPS as readonly string[]).includes(group)) return fail("Esa versión ya no es compatible.");
  return saveSiteSettings(group, rev.data);
}

/* -------------------------------- imágenes -------------------------------- */

export type UploadedImage = { url: string; width: number; height: number; kb: number; warnings: string[] };

/** Sube una foto al bucket `sitio`, normalizada a webp (máx. 2400 px) como las fotos de producto. */
export async function uploadSiteImage(formData: FormData): Promise<CmsResult<UploadedImage>> {
  const me = await guard();
  if (!me) return fail(FORBIDDEN);
  const file = formData.get("file");
  const minWidth = Number(formData.get("minWidth") ?? 0) || 0;
  if (!(file instanceof File) || file.size === 0) return fail("Elige una foto.");
  if (file.size > 25 * 1024 * 1024) return fail("La foto supera 25 MB.");
  if (!/^image\/(jpeg|png|webp|avif|heic|heif)$/.test(file.type)) return fail("Solo imágenes JPG, PNG o WebP.");
  let out: { data: Buffer; info: { width: number; height: number } };
  try {
    out = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    return fail("No es una imagen válida.");
  }
  const name = `${new Date().toISOString().slice(0, 7)}/${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.webp`;
  const supabase = await createClient();
  const { error } = await supabase.storage.from("sitio").upload(name, out.data, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
  if (error) {
    console.error("[cms] subir imagen", error.message);
    return fail("No se pudo subir la foto.");
  }
  const kb = Math.round(out.data.length / 1024);
  const warnings: string[] = [];
  if (minWidth && out.info.width < minWidth) warnings.push(`Mide ${out.info.width} px de ancho: para esta sección conviene al menos ${minWidth} px.`);
  if (kb > 400) warnings.push(`Pesa ${kb} KB: puede cargar lento en celulares.`);
  const url = `${publicEnv.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/sitio/${name}`;
  return ok("Foto subida.", { url, width: out.info.width, height: out.info.height, kb, warnings });
}
