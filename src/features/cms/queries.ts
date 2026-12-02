import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { createClient, createPublicClient } from "@/lib/supabase/server";
import { getSessionProfile, isStaff } from "@/lib/auth/session";
import type { Json, SiteFaqRow, SiteMenuRow, SiteRevisionRow, SiteSectionRow } from "@/lib/supabase/database.types";
import { DEFAULT_MENUS, DEFAULT_SETTINGS, FALLBACK_FAQS, fallbackSections } from "./defaults";
import {
  FAQ_PLACEMENTS,
  faqSchema,
  MENU_KEYS,
  SECTION_TYPES,
  SETTINGS_GROUPS,
  menuDataSchema,
  parseSectionData,
  settingsGroupSchemas,
  type Faq,
  type FaqPlacement,
  type MenuData,
  type MenuKey,
  type Menus,
  type Section,
  type SectionType,
  type SiteSettings,
} from "./schemas";
import { CMS_TAGS } from "./tags";

/* Lectura del CMS para el sitio público: caché de datos con tags (se invalida al publicar),
   revalidación de respaldo cada 10 min y, si la BD no responde, el contenido sembrado. */

const REVALIDATE = 600;

const isSectionType = (t: string): t is SectionType => (SECTION_TYPES as readonly string[]).includes(t);
const isMenuKey = (k: string): k is MenuKey => (MENU_KEYS as readonly string[]).includes(k);

/* ------------------------------- ajustes ------------------------------- */

/** Cada grupo se valida por separado: un grupo roto cae a su valor por defecto sin tumbar el resto. */
export function parseSettings(row: Partial<Record<(typeof SETTINGS_GROUPS)[number], Json>> | null): SiteSettings {
  if (!row) return DEFAULT_SETTINGS;
  const out = { ...DEFAULT_SETTINGS };
  for (const g of SETTINGS_GROUPS) {
    const merged = { ...DEFAULT_SETTINGS[g], ...(row[g] && typeof row[g] === "object" && !Array.isArray(row[g]) ? (row[g] as Record<string, unknown>) : {}) };
    const parsed = settingsGroupSchemas[g].safeParse(merged);
    if (parsed.success) (out as Record<string, unknown>)[g] = parsed.data;
    else console.error(`[cms] ajustes.${g} inválidos, se usa el valor por defecto`);
  }
  return out;
}

const cachedSettings = unstable_cache(
  async () => {
    const { data, error } = await createPublicClient().from("site_settings").select("brand, contact, socials, policies, seo").eq("id", 1).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  },
  ["cms-site-settings"],
  { tags: [CMS_TAGS.settings], revalidate: REVALIDATE },
);

/**
 * Marca, contacto, redes, políticas y SEO por defecto. Exportado para otras features
 * (SEO técnico, JSON-LD, correos). Nunca falla: sin BD devuelve el contenido sembrado.
 */
export const getSiteSettings = cache(async (): Promise<SiteSettings> => {
  try {
    const published = await cachedSettings();
    if (await isPreview()) {
      const draft = await readDraft("settings");
      if (draft) return parseSettings({ ...(published ?? {}), ...draft });
    }
    return parseSettings(published);
  } catch (e) {
    console.error("[cms] ajustes:", e instanceof Error ? e.message : e);
    return DEFAULT_SETTINGS;
  }
});

/* ------------------------------ vista previa ------------------------------ */

/** ¿Este request es la vista previa de un admin? (Draft Mode + sesión con rol admin). */
export const isPreview = cache(async (): Promise<boolean> => {
  try {
    const { isEnabled } = await draftMode();
    if (!isEnabled) return false;
  } catch {
    return false; // fuera de un request (tareas, correos programados): nunca hay vista previa
  }
  return isStaff(await getSessionProfile());
});

/** Borrador global (solo admin, RLS). null si no hay. */
async function readDraft(key: "settings" | "announcement"): Promise<Record<string, Json> | null> {
  const { data } = await (await createClient()).from("site_drafts").select("data").eq("key", key).maybeSingle();
  return data?.data && typeof data.data === "object" && !Array.isArray(data.data) ? (data.data as Record<string, Json>) : null;
}

/** Barra de anuncios en borrador, solo en la vista previa del admin (null = usar la publicada). */
export const getPreviewAnnouncement = cache(async (): Promise<string[] | null> => {
  try {
    if (!(await isPreview())) return null;
    const d = await readDraft("announcement");
    return d && Array.isArray(d.lines) ? d.lines.filter((l): l is string => typeof l === "string" && l.trim().length > 0) : null;
  } catch {
    return null;
  }
});

/* -------------------------------- menús -------------------------------- */

function toMenus(rows: Array<{ key: string; title: string; items: Json; draft?: Json | null }>, useDraft: boolean): Menus {
  const out: Menus = { ...DEFAULT_MENUS };
  for (const r of rows) {
    if (!isMenuKey(r.key)) continue;
    const source = useDraft && r.draft ? r.draft : { title: r.title, items: r.items };
    const parsed = menuDataSchema.safeParse(source);
    if (parsed.success) out[r.key] = parsed.data;
    else console.error(`[cms] menú ${r.key} inválido, se usa el valor por defecto`);
  }
  return out;
}

const cachedMenus = unstable_cache(
  async () => {
    const { data, error } = await createPublicClient().from("site_menus_live").select("key, title, items");
    if (error) throw new Error(error.message);
    return data;
  },
  ["cms-site-menus"],
  { tags: [CMS_TAGS.menus], revalidate: REVALIDATE },
);

export const getMenus = cache(async (): Promise<Menus> => {
  try {
    if (await isPreview()) {
      const { data, error } = await (await createClient()).from("site_menus").select("key, title, items, draft");
      if (error) throw new Error(error.message);
      return toMenus(data, true);
    }
    return toMenus(await cachedMenus(), false);
  } catch (e) {
    console.error("[cms] menús:", e instanceof Error ? e.message : e);
    return DEFAULT_MENUS;
  }
});

/* ------------------------------ secciones ------------------------------ */

function toSections(rows: Array<{ id: string; type: string; data: Json; draft?: Json | null }>, useDraft: boolean): Section[] {
  const out: Section[] = [];
  for (const r of rows) {
    if (!isSectionType(r.type)) continue;
    const parsed = parseSectionData(r.type, useDraft && r.draft ? r.draft : r.data);
    if (parsed.success) out.push({ id: r.id, type: r.type, data: parsed.data } as Section);
    else console.error(`[cms] sección ${r.id} (${r.type}) inválida: se omite`);
  }
  return out;
}

const cachedSections = unstable_cache(
  async (page: string) => {
    const { data, error } = await createPublicClient().from("site_sections_live").select("id, type, data").eq("page", page).order("position").order("id");
    if (error) throw new Error(error.message);
    return data;
  },
  ["cms-site-sections"],
  { tags: [CMS_TAGS.sections], revalidate: REVALIDATE },
);

type PreviewRow = Pick<SiteSectionRow, "id" | "type" | "data" | "draft" | "visible" | "position" | "draft_visible" | "draft_position" | "draft_deleted" | "starts_at" | "ends_at">;

/** Vista previa: aplica el borrador completo (contenido, visibilidad, orden y eliminación) y la vigencia. */
function previewRows(rows: PreviewRow[]): PreviewRow[] {
  const now = Date.now();
  return rows
    .filter((r) => !r.draft_deleted && (r.draft_visible ?? r.visible))
    .filter((r) => (!r.starts_at || new Date(r.starts_at).getTime() <= now) && (!r.ends_at || new Date(r.ends_at).getTime() > now))
    .sort((a, b) => (a.draft_position ?? a.position) - (b.draft_position ?? b.position) || a.id.localeCompare(b.id));
}

/**
 * Secciones visibles y vigentes de una página, en orden. En vista previa (admin) usa los borradores.
 * La vigencia (desde/hasta) se evalúa en la vista; con la caché, un cambio de vigencia puede tardar
 * hasta 10 min en verse (o al instante si se publica algo). Sin filas (o sin BD): el contenido sembrado.
 */
export const getPageSections = cache(async (page: string): Promise<{ sections: Section[]; preview: boolean; fallback: boolean }> => {
  try {
    if (await isPreview()) {
      const { data, error } = await (await createClient())
        .from("site_sections")
        .select("id, type, data, draft, visible, position, draft_visible, draft_position, draft_deleted, starts_at, ends_at")
        .eq("page", page);
      if (error) throw new Error(error.message);
      return { sections: toSections(previewRows(data), true), preview: true, fallback: false };
    }
    const rows = await cachedSections(page);
    if (!rows.length) {
      const fb = fallbackSections(page);
      if (fb.length) return { sections: fb, preview: false, fallback: true };
    }
    return { sections: toSections(rows, false), preview: false, fallback: false };
  } catch (e) {
    console.error("[cms] secciones:", e instanceof Error ? e.message : e);
    return { sections: fallbackSections(page), preview: false, fallback: true };
  }
});

/* --------------------------------- FAQ --------------------------------- */

const cachedFaqs = unstable_cache(
  async () => {
    const { data, error } = await createPublicClient().from("site_faqs_live").select("id, question, answer, placements, position").order("position").order("id");
    if (error) throw new Error(error.message);
    return data;
  },
  ["cms-site-faqs"],
  { tags: [CMS_TAGS.faqs], revalidate: REVALIDATE },
);

const asPlacements = (p: string[]): FaqPlacement[] => p.filter((x): x is FaqPlacement => (FAQ_PLACEMENTS as readonly string[]).includes(x));

/** Pregunta con su borrador aplicado (vista previa y editor). */
export function effectiveFaq(r: Pick<SiteFaqRow, "id" | "question" | "answer" | "placements" | "position" | "visible" | "draft" | "draft_position">): Faq {
  const d = r.draft ? faqSchema.safeParse(r.draft) : null;
  const v = d?.success ? d.data : { question: r.question, answer: r.answer, placements: asPlacements(r.placements), visible: r.visible };
  return { id: r.id, question: v.question, answer: v.answer, placements: asPlacements(v.placements), visible: v.visible, position: r.draft_position ?? r.position };
}

export const getFaqs = cache(async (placement: FaqPlacement): Promise<Faq[]> => {
  try {
    if (await isPreview()) {
      const { data, error } = await (await createClient()).from("site_faqs").select("id, question, answer, placements, position, visible, draft, draft_position, draft_deleted");
      if (error) throw new Error(error.message);
      return data
        .filter((r) => !r.draft_deleted)
        .map(effectiveFaq)
        .filter((f) => f.visible && f.placements.includes(placement))
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    }
    const rows = await cachedFaqs();
    return rows
      .filter((r) => r.placements.includes(placement))
      .map((r) => ({ id: r.id, question: r.question, answer: r.answer, placements: asPlacements(r.placements), position: r.position, visible: true }));
  } catch (e) {
    console.error("[cms] faq:", e instanceof Error ? e.message : e);
    return placement === "home" ? FALLBACK_FAQS : [];
  }
});

/* -------------------------------- admin -------------------------------- */

/** Sección para el asistente y el historial: visibilidad y orden ya con el borrador aplicado. */
export type AdminSection = Pick<SiteSectionRow, "id" | "type" | "position" | "visible" | "starts_at" | "ends_at" | "updated_at"> & {
  data: Json;
  draft: Json | null;
  valid: boolean;
  /** Algo sin publicar (contenido, visibilidad, orden o es nueva). */
  pending: boolean;
};

function toAdminMenus(rows: Array<Pick<SiteMenuRow, "key" | "title" | "items" | "draft" | "updated_at">>): AdminMenu[] {
  const menuRows = new Map(rows.map((m) => [m.key, m]));
  return MENU_KEYS.map((key): AdminMenu => {
    const r = menuRows.get(key);
    const published = r ? menuDataSchema.safeParse({ title: r.title, items: r.items }) : null;
    const draft = r?.draft ? menuDataSchema.safeParse(r.draft) : null;
    return { key, published: published?.success ? published.data : DEFAULT_MENUS[key], draft: draft?.success ? draft.data : null, updated_at: r?.updated_at ?? "" };
  });
}

/** Menús (publicado + borrador) para el editor. */
export async function adminLoadMenus(): Promise<AdminMenu[]> {
  const { data, error } = await (await createClient()).from("site_menus").select("key, title, items, draft, updated_at");
  if (error) throw new Error(error.message);
  return toAdminMenus(data);
}
export type AdminMenu = { key: MenuKey; published: MenuData; draft: MenuData | null; updated_at: string };
export type AdminFaq = Faq & { updated_at: string };
export type AdminRevision = Pick<SiteRevisionRow, "id" | "entity" | "entity_id" | "note" | "created_at"> & { author: string };

/** Todo lo que necesita /admin/contenido, con la sesión del admin (RLS). */
export async function adminLoadContent(page = "home") {
  const supabase = await createClient();
  const [sections, menus, faqs, settings, revisions] = await Promise.all([
    supabase.from("site_sections").select("id, type, position, visible, starts_at, ends_at, data, draft, draft_visible, draft_position, draft_deleted, published_at, updated_at").eq("page", page),
    supabase.from("site_menus").select("key, title, items, draft, updated_at"),
    supabase.from("site_faqs").select("id, question, answer, placements, position, visible, updated_at").order("position").order("id"),
    supabase.from("site_settings").select("brand, contact, socials, policies, seo, updated_at").eq("id", 1).maybeSingle(),
    supabase.from("site_revisions").select("id, entity, entity_id, note, created_at, created_by").order("created_at", { ascending: false }).limit(60),
  ]);
  const error = sections.error ?? menus.error ?? faqs.error ?? settings.error ?? revisions.error;
  if (error) throw new Error(error.message);

  const authorIds = [...new Set((revisions.data ?? []).map((r) => r.created_by).filter((x): x is string => Boolean(x)))];
  const { data: authors } = authorIds.length ? await supabase.from("profiles").select("id, email").in("id", authorIds) : { data: [] };
  const emailOf = new Map((authors ?? []).map((a) => [a.id, a.email]));

  return {
    sections: (sections.data ?? [])
      .filter((s) => !s.draft_deleted)
      .sort((a, b) => (a.draft_position ?? a.position) - (b.draft_position ?? b.position) || a.id.localeCompare(b.id))
      .map(
        (s): AdminSection => ({
          id: s.id,
          type: s.type,
          position: s.draft_position ?? s.position,
          visible: s.draft_visible ?? s.visible,
          starts_at: s.starts_at,
          ends_at: s.ends_at,
          updated_at: s.updated_at,
          data: s.data,
          draft: s.draft,
          valid: isSectionType(s.type) && parseSectionData(s.type, s.draft ?? s.data).success,
          pending: s.draft !== null || s.published_at === null || (s.draft_visible !== null && s.draft_visible !== s.visible) || (s.draft_position !== null && s.draft_position !== s.position),
        }),
      ),
    menus: toAdminMenus(menus.data ?? []),
    faqs: (faqs.data ?? []).map((f: Pick<SiteFaqRow, "id" | "question" | "answer" | "placements" | "position" | "visible" | "updated_at">): AdminFaq => ({ ...f, placements: asPlacements(f.placements) })),
    settings: parseSettings(settings.data),
    revisions: (revisions.data ?? []).map((r): AdminRevision => ({ id: r.id, entity: r.entity, entity_id: r.entity_id, note: r.note, created_at: r.created_at, author: r.created_by ? emailOf.get(r.created_by) ?? "—" : "—" })),
  };
}

export type AdminContent = Awaited<ReturnType<typeof adminLoadContent>>;

/* -------------------------------- editor -------------------------------- */

/** Sección tal como la ve el editor: el borrador aplicado y lo publicado para comparar. */
export type EditorSection = {
  id: string;
  type: SectionType;
  /** Contenido vigente en el editor (borrador o, si no hay, lo publicado). */
  data: Json;
  visible: boolean;
  deleted: boolean;
  /** Nunca publicada (al descartar se borra). */
  isNew: boolean;
  starts_at: string | null;
  ends_at: string | null;
  /** Lo que ve hoy el público (null = sección nueva). */
  published: { data: Json; visible: boolean; position: number } | null;
};
export type PublishState = { version: number; at: string | null; by: string };

/** Secciones de una página (con borradores) y el estado de publicación. Sesión del admin (RLS). */
export async function adminLoadEditor(page: string): Promise<{ sections: EditorSection[]; publish: PublishState }> {
  const supabase = await createClient();
  const [rows, settings] = await Promise.all([
    supabase
      .from("site_sections")
      .select("id, type, data, draft, visible, position, draft_visible, draft_position, draft_deleted, starts_at, ends_at, published_at")
      .eq("page", page),
    supabase.from("site_settings").select("publish_version, published_at, published_by").eq("id", 1).maybeSingle(),
  ]);
  if (rows.error) throw new Error(rows.error.message);
  if (settings.error) throw new Error(settings.error.message);
  let by = "";
  if (settings.data?.published_by) {
    const { data: who } = await supabase.from("profiles").select("email").eq("id", settings.data.published_by).maybeSingle();
    by = who?.email ?? "";
  }
  const sections = rows.data
    .filter((r): r is typeof r & { type: SectionType } => isSectionType(r.type))
    .sort((a, b) => (a.draft_position ?? a.position) - (b.draft_position ?? b.position) || a.id.localeCompare(b.id))
    .map(
      (r): EditorSection => ({
        id: r.id,
        type: r.type,
        data: r.draft ?? r.data,
        visible: r.draft_visible ?? r.visible,
        deleted: r.draft_deleted,
        isNew: r.published_at === null,
        starts_at: r.starts_at,
        ends_at: r.ends_at,
        published: r.published_at === null ? null : { data: r.data, visible: r.visible, position: r.position },
      }),
    );
  return { sections, publish: { version: settings.data?.publish_version ?? 0, at: settings.data?.published_at ?? null, by } };
}

/* --------------------------- editor: ajustes globales --------------------------- */

export type EditorFaq = Faq & { deleted: boolean; isNew: boolean; published: Omit<Faq, "id"> | null };
export type EditorGlobals = {
  /** Ajustes con el borrador aplicado y lo publicado (para el resumen de cambios). */
  settings: SiteSettings;
  publishedSettings: SiteSettings;
  announcement: string[];
  publishedAnnouncement: string[];
  faqs: EditorFaq[];
};

/** Borradores de marca/contacto/políticas/SEO, barra de anuncios y preguntas (sesión admin, RLS). */
export async function adminLoadGlobals(): Promise<EditorGlobals> {
  const supabase = await createClient();
  const [settings, shop, drafts, faqs] = await Promise.all([
    supabase.from("site_settings").select("brand, contact, socials, policies, seo").eq("id", 1).maybeSingle(),
    supabase.from("shop_settings").select("announcement").eq("id", 1).maybeSingle(),
    supabase.from("site_drafts").select("key, data"),
    supabase.from("site_faqs").select("id, question, answer, placements, position, visible, draft, draft_position, draft_deleted, published_at"),
  ]);
  const error = settings.error ?? shop.error ?? drafts.error ?? faqs.error;
  if (error) throw new Error(error.message);
  const draftOf = (k: string) => {
    const d = (drafts.data ?? []).find((x) => x.key === k)?.data;
    return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, Json>) : null;
  };
  const sDraft = draftOf("settings");
  const aDraft = draftOf("announcement");
  const publishedAnnouncement = shop.data?.announcement ?? [];
  return {
    publishedSettings: parseSettings(settings.data),
    settings: parseSettings(sDraft ? { ...(settings.data ?? {}), ...sDraft } : settings.data),
    publishedAnnouncement,
    announcement: aDraft && Array.isArray(aDraft.lines) ? aDraft.lines.filter((l): l is string => typeof l === "string") : publishedAnnouncement,
    faqs: (faqs.data ?? [])
      .map((r): EditorFaq => {
        const e = effectiveFaq(r);
        return {
          ...e,
          deleted: r.draft_deleted,
          isNew: r.published_at === null,
          published: r.published_at === null ? null : { question: r.question, answer: r.answer, placements: asPlacements(r.placements), visible: r.visible, position: r.position },
        };
      })
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)),
  };
}
