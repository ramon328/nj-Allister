"use client";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useTransition, type DragEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Banner } from "@/components/ui";
import { cn, formatDateTime } from "@/lib/format";
import {
  addFaqDraft,
  addSection,
  discardPage,
  duplicateSection,
  loadEditorState,
  publishPage,
  reorderFaqsDraft,
  reorderSections,
  saveAnnouncementDraft,
  saveFaqDraft,
  saveMenuDraft,
  saveSectionDraft,
  saveSettingsDraft,
  setFaqDeleted,
  setSectionDeleted,
  setSectionVisible,
  setSectionWindow,
} from "../actions";
import type { AdminFaq, AdminMenu, AdminRevision, AdminSection, EditorGlobals, EditorSection, PublishState } from "../queries";
import { CMS_PAGES, MENU_KEYS, SECTION_DESCRIPTION, SECTION_LABEL, SETTINGS_GROUPS, type CmsPageKey, type CmsResult, type MenuData, type MenuKey, type PublishConflict, type SectionType, type SiteSettings } from "../schemas";
import { EDITOR_SOURCE, isPreviewMessage, type EditorMessage, type PreviewOp, type PreviewTarget, type SectionAction } from "../preview-protocol";
import { SECTION_FORMS, type Option } from "../ui/descriptors";
import { BlockOpenContext, ObjectEditor, type Errors } from "../ui/fields";
import { LinkTargetsContext, type LinkTarget } from "../ui/link-picker";
import { HistoryPanel } from "../ui/panels";
import { TOKEN_HELP } from "../tokens";
import { MenuEditor } from "./menu-editor";
import { SectionGlyph } from "./section-glyphs";
import { AnnouncementEditor, FaqEditor, GroupForm, GROUP_FIELDS, type DocFaq } from "./theme-settings";

/* Editor visual "Personalizar tienda" (estilo Shopify):
   - Barra lateral: páginas, Encabezado, secciones de la página (arrastrar, ojo, ⋯) y Pie de página.
   - Centro: la tienda real en un iframe con los BORRADORES (Draft Mode), escritorio/tablet/móvil.
   - Cada cambio se ve al tiro en la vista previa (parche optimista por postMessage), se autoguarda
     como borrador en segundo plano (~0,6 s tras dejar de teclear) y luego el servidor re-pinta.
   - Deshacer/rehacer local; Publicar (con resumen y aviso si otro admin publicó) y Descartar. */

type DocSection = { id: string; type: SectionType; data: unknown; visible: boolean; deleted: boolean };
type Doc = { sections: DocSection[]; menus: Record<MenuKey, MenuData>; settings: SiteSettings; announcement: string[]; faqs: DocFaq[] };
type Meta = Pick<EditorSection, "isNew" | "published" | "starts_at" | "ends_at">;
type Selection =
  | { kind: "section"; id: string }
  | { kind: "menu"; key: MenuKey }
  | { kind: "group"; group: "header" | "footer" }
  | { kind: "announcement" }
  | { kind: "theme"; tab: "marca" | "seo" | "faq" | "historial" }
  | null;
type SaveStatus = "saved" | "saving" | "invalid" | "error";
type Device = "desktop" | "tablet" | "mobile";

const MENU_NAME: Record<MenuKey, string> = { header: "Menú principal", mobile: "Menú del celular", footer_1: "Columna 1 del pie", footer_2: "Columna 2 del pie", footer_3: "Columna Contacto" };
const DEVICES: Array<{ key: Device; label: string; width: number | null }> = [
  { key: "desktop", label: "Escritorio", width: null },
  { key: "tablet", label: "Tablet", width: 820 },
  { key: "mobile", label: "Celular", width: 390 },
];
const PAGE_TYPES: Record<"home" | "inner", SectionType[]> = {
  home: ["hero", "banner", "product_row", "social_reels", "category_tiles", "benefits", "editorial", "faq", "instagram", "text"],
  inner: ["prose", "text", "banner", "benefits", "faq", "product_row", "category_tiles", "editorial", "instagram"],
};

/** JSON con claves ordenadas: el orden de claves de Postgres (jsonb) no cuenta como cambio. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
/** Documento comparable: las secciones eliminadas no cuentan (estén o no en la lista). */
const docKey = (d: Doc) => stable({ ...d, sections: d.sections.filter((s) => !s.deleted), faqs: d.faqs.filter((f) => !f.deleted) });
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function toDoc(sections: EditorSection[], menus: AdminMenu[], g: EditorGlobals): Doc {
  const m = Object.fromEntries(menus.map((x) => [x.key, x.draft ?? x.published])) as Record<MenuKey, MenuData>;
  return {
    sections: sections.map((s) => ({ id: s.id, type: s.type, data: s.data, visible: s.visible, deleted: s.deleted })),
    menus: m,
    settings: g.settings,
    announcement: g.announcement,
    faqs: g.faqs.map((f) => ({ id: f.id, question: f.question, answer: f.answer, placements: f.placements, visible: f.visible, deleted: f.deleted })),
  };
}
type Published = { settings: SiteSettings; announcement: string[]; faqs: Map<string, { isNew: boolean; data: string | null; position: number }> };
const toPublished = (g: EditorGlobals): Published => ({
  settings: g.publishedSettings,
  announcement: g.publishedAnnouncement,
  faqs: new Map(g.faqs.map((f) => [f.id, { isNew: f.isNew, data: f.published ? stable({ question: f.published.question, answer: f.published.answer, placements: f.published.placements, visible: f.published.visible }) : null, position: f.published?.position ?? 0 }])),
});
const toMeta = (sections: EditorSection[]) => new Map<string, Meta>(sections.map((s) => [s.id, { isNew: s.isNew, published: s.published, starts_at: s.starts_at, ends_at: s.ends_at }]));

/** Claves que no son texto visible: no se buscan en la vista previa. */
const NOT_TEXT = new Set(["href", "focal", "alt", "layout", "anchor", "source", "collection", "url", "starts_at", "ends_at"]);

/** Hojas de texto que cambiaron entre dos valores (mismas rutas; lo agregado/quitado lo pinta el servidor). */
function changedLeaves(a: unknown, b: unknown, key: string, out: Array<{ key: string; from: string; to: string }>) {
  if (typeof a === "string" && typeof b === "string") {
    if (a !== b) out.push({ key, from: a, to: b });
  } else if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) changedLeaves(a[i], b[i], key, out);
  } else if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of Object.keys(b)) changedLeaves((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], k, out);
  }
}
function leafOps(a: unknown, b: unknown, scopes: PreviewTarget[], out: PreviewOp[]) {
  const leaves: Array<{ key: string; from: string; to: string }> = [];
  changedLeaves(a, b, "", leaves);
  for (const l of leaves) {
    if (NOT_TEXT.has(l.key)) continue;
    for (const scope of scopes) out.push({ kind: l.key === "src" ? "src" : "text", scope, from: l.from, to: l.to });
  }
}
const shown = (s: DocSection) => s.visible && !s.deleted;
const orderOf = (d: Doc) => d.sections.filter(shown).map((s) => s.id);

/** Lo que la vista previa puede cambiar al tiro entre dos documentos (el resto llega con el refresh). */
function previewOps(prev: Doc, next: Doc): PreviewOp[] {
  const ops: PreviewOp[] = [];
  const before = new Map(prev.sections.map((s) => [s.id, s]));
  for (const s of next.sections) {
    const p = before.get(s.id);
    if (!p) continue;
    if (p.data !== s.data) leafOps(p.data, s.data, [{ kind: "section", id: s.id }], ops);
    if (shown(p) !== shown(s)) ops.push({ kind: "visible", id: s.id, visible: shown(s) });
  }
  const order = orderOf(next);
  if (order.join() !== orderOf(prev).join()) ops.push({ kind: "order", ids: order });
  for (const k of MENU_KEYS) if (prev.menus[k] !== next.menus[k]) leafOps(prev.menus[k], next.menus[k], [{ kind: "group", group: k.startsWith("footer") ? "footer" : "header" }], ops);
  for (const g of SETTINGS_GROUPS) if (prev.settings[g] !== next.settings[g]) leafOps(prev.settings[g], next.settings[g], [{ kind: "group", group: "header" }, { kind: "group", group: "footer" }], ops);
  if (prev.announcement !== next.announcement) leafOps(prev.announcement, next.announcement, [{ kind: "group", group: "announcement" }], ops);
  return ops;
}

/** Texto corto para la fila: título de la sección o cantidad de elementos. */
function summary(s: DocSection): string {
  const d = obj(s.data);
  const t = [d.title, d.title_em].filter((x) => typeof x === "string" && x).join(" ");
  if (t) return t;
  if (Array.isArray(d.items)) return `${d.items.length} elementos`;
  return "";
}

export type ThemeEditorProps = {
  page: CmsPageKey;
  sections: EditorSection[];
  publish: PublishState;
  menus: AdminMenu[];
  globals: EditorGlobals;
  faqs: AdminFaq[];
  revisions: AdminRevision[];
  historySections: AdminSection[];
  collections: Option[];
  targets: LinkTarget[];
  /** Huella de ajustes/FAQ/anuncios: si cambia (al guardar Marca/SEO/FAQ) se refresca la vista previa. */
  stamp: string;
};

export function ThemeEditor(props: ThemeEditorProps) {
  const { page } = props;
  const router = useRouter();
  const pageInfo = CMS_PAGES.find((p) => p.key === page) ?? CMS_PAGES[0];

  /* ------------------------------ documento + historial ------------------------------ */
  const [hist, setHist] = useState<{ past: Doc[]; present: Doc; future: Doc[] }>(() => ({ past: [], present: toDoc(props.sections, props.menus, props.globals), future: [] }));
  const doc = hist.present;
  const [meta, setMeta] = useState(() => toMeta(props.sections));
  const [publishedMenus, setPublishedMenus] = useState(() => Object.fromEntries(props.menus.map((m) => [m.key, m.published])) as Record<MenuKey, MenuData>);
  const [version, setVersion] = useState(props.publish);
  const [published, setPublished] = useState(() => toPublished(props.globals));
  const server = useRef<Doc>(doc);
  const present = useRef<Doc>(doc);
  const lastEdit = useRef<{ key: string; at: number } | null>(null);
  useEffect(() => {
    present.current = doc;
  }, [doc]);

  const [errors, setErrors] = useState<Record<string, Errors>>({});
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [selection, setSelection] = useState<Selection>(null);
  const [device, setDevice] = useState<Device>("desktop");
  const [notice, setNotice] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [library, setLibrary] = useState(false);
  const [confirm, setConfirm] = useState<null | { kind: "publish" } | { kind: "conflict"; conflict: PublishConflict } | { kind: "discard" }>(null);
  /** ¿Hay cambios que todavía no se ven en la tienda? y "Guardar" para ⌘S (se actualizan en cada render). */
  const unsaved = useRef(false);
  const saveNow = useRef<() => void>(() => undefined);
  const [busy, startBusy] = useTransition();

  /* ------------------------------------ vista previa ------------------------------------ */
  const frame = useRef<HTMLIFrameElement>(null);
  const [frameReady, setFrameReady] = useState(false);
  const previewSrc = `/api/admin/contenido/vista-previa?ruta=${encodeURIComponent(pageInfo.path)}`;
  const send = useCallback((m: EditorMessage) => frame.current?.contentWindow?.postMessage(m, window.location.origin), []);
  /** `seq`: número del último cambio enviado a la vista previa; `savedSeq`: el último que ya está guardado. */
  const seq = useRef(0);
  const savedSeq = useRef(0);
  const refreshPreview = useCallback(() => send({ source: EDITOR_SOURCE, type: "refresh", seq: savedSeq.current, order: orderOf(server.current) }), [send]);
  /** Muestra el cambio al tiro en la vista previa, antes de guardarlo. */
  const patchPreview = useCallback(
    (prev: Doc, next: Doc) => {
      const ops = previewOps(prev, next);
      seq.current += 1;
      if (ops.length) send({ source: EDITOR_SOURCE, type: "patch", seq: seq.current, ops });
    },
    [send],
  );

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow || !isPreviewMessage(e.data)) return;
      if (e.data.type === "ready") setFrameReady(true);
      else if (e.data.type === "select") {
        const t: PreviewTarget = e.data.target;
        if (t.kind === "section") setSelection({ kind: "section", id: t.id });
        else if (t.group === "announcement") setSelection({ kind: "announcement" });
        else setSelection({ kind: "group", group: t.group });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Marca/SEO/FAQ guardan con router.refresh(): el servidor vuelve a pintar y la vista previa se actualiza.
  const firstStamp = useRef(props.stamp);
  useEffect(() => {
    if (props.stamp !== firstStamp.current) refreshPreview();
  }, [props.stamp, refreshPreview]);

  // Resalta en la vista previa lo elegido en la barra lateral.
  useEffect(() => {
    if (!frameReady) return;
    const target: PreviewTarget | null =
      selection?.kind === "section" ? { kind: "section", id: selection.id }
      : selection?.kind === "announcement" ? { kind: "group", group: "announcement" }
      : selection?.kind === "group" ? { kind: "group", group: selection.group }
      : selection?.kind === "menu" ? { kind: "group", group: selection.key.startsWith("footer") ? "footer" : "header" }
      : null;
    send({ source: EDITOR_SOURCE, type: "select", target });
  }, [selection, frameReady, send]);

  /* ------------------------------------ autoguardado ------------------------------------ */
  const running = useRef(false);
  const again = useRef(false);
  /** La vista previa debe re-pintarse aunque el guardado no cambie nada (sección recién agregada). */
  const staleFrame = useRef(false);
  const timer = useRef<number | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => undefined);

  const flush = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    const target = present.current;
    const targetSeq = seq.current;
    const base = server.current;
    const baseById = new Map(base.sections.map((s) => [s.id, s]));
    const nextErrors: Record<string, Errors> = {};
    let changed = false;
    let invalid = false;
    let failed = false;
    const acked = new Map(base.sections.map((s) => [s.id, { ...s }]));
    const note = (r: CmsResult<unknown>, key: string, ok: () => void) => {
      if (r.ok) {
        ok();
        changed = true;
      } else if (r.fieldErrors) {
        nextErrors[key] = r.fieldErrors;
        invalid = true;
      } else failed = true;
    };
    try {
      await Promise.all(
        target.sections.map(async (s) => {
          const b = baseById.get(s.id);
          if (!b) return;
          const a = acked.get(s.id)!;
          if (stable(s.data) !== stable(b.data)) note(await saveSectionDraft(s.id, s.data, s.type), s.id, () => { a.data = s.data; });
          if (s.visible !== b.visible) note(await setSectionVisible(s.id, s.visible), s.id, () => { a.visible = s.visible; });
          if (s.deleted !== b.deleted) note(await setSectionDeleted(s.id, s.deleted), s.id, () => { a.deleted = s.deleted; });
        }),
      );
      // Secciones que ya no están en el documento (p. ej. deshacer "Agregar"): se eliminan en borrador.
      const inTarget = new Set(target.sections.map((s) => s.id));
      await Promise.all(
        base.sections.filter((b) => !inTarget.has(b.id) && !b.deleted).map(async (b) => {
          note(await setSectionDeleted(b.id, true), b.id, () => { acked.get(b.id)!.deleted = true; });
        }),
      );
      const ids = target.sections.map((s) => s.id);
      let order = base.sections.map((s) => s.id);
      if (ids.join() !== order.join() && ids.length) note(await reorderSections(ids), "_order", () => { order = ids; });
      const menus = { ...base.menus };
      await Promise.all(
        MENU_KEYS.map(async (k) => {
          if (stable(target.menus[k]) !== stable(base.menus[k])) note(await saveMenuDraft(k, target.menus[k]), `menu:${k}`, () => { menus[k] = target.menus[k]; });
        }),
      );
      // Ajustes globales, barra de anuncios y preguntas (también borrador).
      const settings = { ...base.settings };
      await Promise.all(
        SETTINGS_GROUPS.map(async (g) => {
          if (stable(target.settings[g]) !== stable(base.settings[g])) note(await saveSettingsDraft(g, target.settings[g]), `settings:${g}`, () => { (settings as Record<string, unknown>)[g] = target.settings[g]; });
        }),
      );
      let announcement = base.announcement;
      if (stable(target.announcement) !== stable(base.announcement)) note(await saveAnnouncementDraft(target.announcement), "announcement", () => { announcement = target.announcement; });
      const baseFaqs = new Map(base.faqs.map((f) => [f.id, f]));
      const ackFaqs = new Map(base.faqs.map((f) => [f.id, { ...f }]));
      const targetFaqIds = new Set(target.faqs.map((f) => f.id));
      await Promise.all([
        ...target.faqs.map(async (f) => {
          const b = baseFaqs.get(f.id);
          if (!b) return;
          const a = ackFaqs.get(f.id)!;
          const pick = (x: DocFaq) => stable({ question: x.question, answer: x.answer, placements: x.placements, visible: x.visible });
          if (pick(f) !== pick(b)) note(await saveFaqDraft(f.id, { question: f.question, answer: f.answer, placements: f.placements, visible: f.visible }), f.id, () => { Object.assign(a, { question: f.question, answer: f.answer, placements: f.placements, visible: f.visible }); });
          if (f.deleted !== b.deleted) note(await setFaqDeleted(f.id, f.deleted), f.id, () => { a.deleted = f.deleted; });
        }),
        ...base.faqs.filter((b) => !targetFaqIds.has(b.id) && !b.deleted).map(async (b) => note(await setFaqDeleted(b.id, true), b.id, () => { ackFaqs.get(b.id)!.deleted = true; })),
      ]);
      let faqOrder = base.faqs.map((f) => f.id);
      const tFaqIds = target.faqs.map((f) => f.id);
      if (tFaqIds.length && tFaqIds.join() !== faqOrder.join()) note(await reorderFaqsDraft(tFaqIds), "_faqorder", () => { faqOrder = tFaqIds; });
      const faqListed = new Set(faqOrder);
      const faqs = [...faqOrder, ...base.faqs.map((f) => f.id).filter((id) => !faqListed.has(id))].map((id) => ackFaqs.get(id)).filter((f): f is DocFaq => Boolean(f));
      const listed = new Set(order);
      const full = [...order, ...base.sections.map((s) => s.id).filter((id) => !listed.has(id))];
      server.current = { sections: full.map((id) => acked.get(id)).filter((s): s is DocSection => Boolean(s)), menus, settings, announcement, faqs };
    } catch {
      failed = true;
    }
    setErrors(nextErrors);
    setStatus(failed ? "error" : invalid ? "invalid" : "saved");
    savedSeq.current = targetSeq;
    if (changed || staleFrame.current) {
      staleFrame.current = false;
      refreshPreview();
    }
    running.current = false;
    if (again.current) {
      again.current = false;
      void flushRef.current();
    }
  }, [refreshPreview]);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  /** Clics (ocultar, ordenar, deshacer…) se guardan al tiro; al teclear se espera una pausa (la vista previa ya cambió). */
  const schedule = useCallback((typing = false) => {
    setStatus("saving");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void flush();
    }, typing ? 600 : 0);
  }, [flush]);

  /** Aplica un cambio (con historial). `coalesce` agrupa tecleo seguido en un solo paso de deshacer. */
  const commit = useCallback(
    (next: Doc, coalesce?: string) => {
      const now = Date.now();
      const merge = coalesce && lastEdit.current?.key === coalesce && now - lastEdit.current.at < 1200;
      lastEdit.current = coalesce ? { key: coalesce, at: now } : null;
      setHist((h) => ({ past: merge ? h.past : [...h.past.slice(-80), h.present], present: next, future: [] }));
      patchPreview(present.current, next);
      present.current = next;
      schedule(Boolean(coalesce));
    },
    [schedule, patchPreview],
  );
  const undo = useCallback(() => {
    if (!hist.past.length) return;
    const prev = hist.past[hist.past.length - 1];
    setHist({ past: hist.past.slice(0, -1), present: prev, future: [hist.present, ...hist.future] });
    patchPreview(present.current, prev);
    present.current = prev;
    lastEdit.current = null;
    schedule();
  }, [hist, schedule, patchPreview]);
  const redo = useCallback(() => {
    if (!hist.future.length) return;
    const next = hist.future[0];
    setHist({ past: [...hist.past, hist.present], present: next, future: hist.future.slice(1) });
    patchPreview(present.current, next);
    present.current = next;
    lastEdit.current = null;
    schedule();
  }, [hist, schedule, patchPreview]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveNow.current();
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    // Como Shopify: avisa si se sale con cambios que todavía no están en la tienda.
    const onLeave = (e: BeforeUnloadEvent) => {
      if (status === "saving" || unsaved.current) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [undo, redo, status]);

  /* ------------------------- recarga desde el servidor (asistente, otro admin) ------------------------- */
  const reload = useCallback(
    async (opts: { force?: boolean } = {}) => {
      const r = await loadEditorState(page);
      if (!r.ok || !r.data) return false;
      const fresh = toDoc(r.data.sections, r.data.menus, r.data.globals);
      const pristine = docKey(present.current) === docKey(server.current) && !running.current;
      if (!opts.force && (!pristine || docKey(fresh) === docKey(server.current))) {
        setVersion(r.data.publish);
        return false;
      }
      server.current = fresh;
      present.current = fresh;
      savedSeq.current = seq.current;
      setHist({ past: [], present: fresh, future: [] });
      setMeta(toMeta(r.data.sections));
      setPublishedMenus(Object.fromEntries(r.data.menus.map((m) => [m.key, m.published])) as Record<MenuKey, MenuData>);
      setVersion(r.data.publish);
      setPublished(toPublished(r.data.globals));
      setErrors({});
      setStatus("saved");
      refreshPreview();
      return true;
    },
    [page, refreshPreview],
  );
  useEffect(() => {
    // Volver del iframe también dispara "focus": sin este freno cada clic en la vista previa pedía
    // el estado completo al servidor, y esa acción hacía fila delante del autoguardado.
    let last = Date.now();
    const busySaving = () => running.current || timer.current !== null;
    const onFocus = () => {
      if (Date.now() - last < 15_000 || busySaving()) return;
      last = Date.now();
      void reload();
    };
    const onChanged = () => void reload();
    window.addEventListener("focus", onFocus);
    window.addEventListener("cms:changed", onChanged);
    const iv = window.setInterval(() => { if (document.visibilityState === "visible" && !busySaving()) void reload(); }, 20_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("cms:changed", onChanged);
      window.clearInterval(iv);
    };
  }, [reload]);

  /* ------------------------------------ cambios pendientes ------------------------------------ */
  const changes = useMemo(() => {
    const out: string[] = [];
    const alive = doc.sections.filter((s) => !s.deleted);
    for (const s of doc.sections) {
      const m = meta.get(s.id);
      const name = `${SECTION_LABEL[s.type]}${summary(s) ? ` · ${summary(s)}` : ""}`;
      if (!m) continue;
      if (s.deleted) {
        if (!m.isNew) out.push(`Eliminar: ${name}`);
        continue;
      }
      if (m.isNew || !m.published) {
        out.push(`Nueva: ${name}`);
        continue;
      }
      if (stable(s.data) !== stable(m.published.data)) out.push(`Editada: ${name}`);
      if (s.visible !== m.published.visible) out.push(`${s.visible ? "Mostrar" : "Ocultar"}: ${name}`);
    }
    const before = alive.filter((s) => meta.get(s.id)?.published).sort((a, b) => (meta.get(a.id)?.published?.position ?? 0) - (meta.get(b.id)?.published?.position ?? 0)).map((s) => s.id);
    const now = alive.filter((s) => meta.get(s.id)?.published).map((s) => s.id);
    if (before.join() !== now.join()) out.push("Nuevo orden de las secciones");
    for (const k of MENU_KEYS) if (stable(doc.menus[k]) !== stable(publishedMenus[k])) out.push(`${MENU_NAME[k]}`);
    for (const g of SETTINGS_GROUPS) if (stable(doc.settings[g]) !== stable(published.settings[g])) out.push(GROUP_FIELDS[g].title);
    if (stable(doc.announcement.filter((l) => l.trim())) !== stable(published.announcement)) out.push("Barra de anuncios");
    const aliveFaqs = doc.faqs.filter((f) => !f.deleted);
    for (const f of doc.faqs) {
      const p = published.faqs.get(f.id);
      if (!p) continue;
      if (f.deleted) {
        if (!p.isNew) out.push(`Eliminar pregunta: ${f.question}`);
      } else if (p.isNew) out.push(`Nueva pregunta: ${f.question}`);
      else if (stable({ question: f.question, answer: f.answer, placements: f.placements, visible: f.visible }) !== p.data) out.push(`Pregunta editada: ${f.question}`);
    }
    const fBefore = aliveFaqs.filter((f) => !published.faqs.get(f.id)?.isNew).sort((a, b) => (published.faqs.get(a.id)?.position ?? 0) - (published.faqs.get(b.id)?.position ?? 0)).map((f) => f.id);
    const fNow = aliveFaqs.filter((f) => !published.faqs.get(f.id)?.isNew).map((f) => f.id);
    if (fBefore.join() !== fNow.join()) out.push("Nuevo orden de las preguntas");
    return out;
  }, [doc, meta, publishedMenus, published]);

  /* ------------------------------------ acciones ------------------------------------ */
  const visible = doc.sections.filter((s) => !s.deleted);
  const updateSection = (id: string, patch: Partial<DocSection>, coalesce?: string) =>
    commit({ ...doc, sections: doc.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) }, coalesce);
  const moveSection = (from: string, to: string) => {
    if (from === to) return;
    const ids = doc.sections.map((s) => s.id);
    const src = doc.sections.find((s) => s.id === from)!;
    const rest = doc.sections.filter((s) => s.id !== from);
    const at = rest.findIndex((s) => s.id === to);
    const fromIdx = ids.indexOf(from);
    const toIdx = ids.indexOf(to);
    rest.splice(fromIdx < toIdx ? at + 1 : at, 0, src);
    commit({ ...doc, sections: rest });
  };
  const nudge = (id: string, d: -1 | 1) => {
    const i = visible.findIndex((s) => s.id === id);
    const j = i + d;
    if (i < 0 || j < 0 || j >= visible.length) return;
    moveSection(id, visible[j].id);
  };
  const insertFromServer = (s: EditorSection, afterId?: string) => {
    setMeta((m) => new Map(m).set(s.id, { isNew: s.isNew, published: s.published, starts_at: s.starts_at, ends_at: s.ends_at }));
    const ds: DocSection = { id: s.id, type: s.type, data: s.data, visible: s.visible, deleted: false };
    // El servidor ya la tiene (al final): se agrega a "lo guardado" y el orden local la ubica.
    server.current = { ...server.current, sections: [...server.current.sections, { ...ds }] };
    const list = [...present.current.sections];
    const at = afterId ? list.findIndex((x) => x.id === afterId) + 1 : list.length;
    list.splice(at > 0 ? at : list.length, 0, ds);
    staleFrame.current = true;
    commit({ ...present.current, sections: list });
    setSelection({ kind: "section", id: s.id });
  };
  const add = (type: SectionType) =>
    startBusy(async () => {
      const r = await addSection(type, page);
      setLibrary(false);
      if (!r.ok || !r.data) return setNotice({ tone: "error", text: r.message });
      insertFromServer(r.data);
    });
  const duplicate = (id: string) =>
    startBusy(async () => {
      const r = await duplicateSection(id);
      if (!r.ok || !r.data) return setNotice({ tone: "error", text: r.message });
      insertFromServer(r.data, id);
    });
  const addFaq = () =>
    startBusy(async () => {
      const r = await addFaqDraft();
      if (!r.ok || !r.data) return setNotice({ tone: "error", text: r.message });
      const f: DocFaq = { id: r.data.id, question: "¿Nueva pregunta?", answer: "Escribe aquí la respuesta.", placements: ["home"], visible: true, deleted: false };
      server.current = { ...server.current, faqs: [...server.current.faqs, { ...f }] };
      setPublished((p) => ({ ...p, faqs: new Map(p.faqs).set(f.id, { isNew: true, data: null, position: 0 }) }));
      commit({ ...present.current, faqs: [...present.current.faqs, f] });
    });
  const remove = (id: string) => {
    updateSection(id, { deleted: true });
    if (selection?.kind === "section" && selection.id === id) setSelection(null);
    setNotice({ tone: "info", text: "Sección eliminada del borrador. Usa Deshacer si fue un error." });
  };

  // Barrita flotante de la vista previa: duplicar, ocultar/mostrar o eliminar la sección elegida.
  const onSectionAction = useEffectEvent((id: string, action: SectionAction) => {
    const s = present.current.sections.find((x) => x.id === id && !x.deleted);
    if (!s || busy) return;
    if (action === "duplicate") duplicate(id);
    else if (action === "toggle") updateSection(id, { visible: !s.visible });
    else remove(id);
  });
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow || !isPreviewMessage(e.data)) return;
      if (e.data.type === "action") onSectionAction(e.data.id, e.data.action);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const doPublish = (force: boolean) =>
    startBusy(async () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = null;
      await flush();
      if (docKey(present.current) !== docKey(server.current)) {
        setConfirm(null);
        return setNotice({ tone: "error", text: "Hay campos con errores: corrígelos (marcados en rojo) antes de publicar." });
      }
      const r = await publishPage(page, version.version, force);
      if (!r.ok && r.conflict) return setConfirm({ kind: "conflict", conflict: r.conflict });
      setConfirm(null);
      if (!r.ok) return setNotice({ tone: "error", text: r.message });
      await reload({ force: true });
      setNotice({ tone: "success", text: r.message });
    });
  const doDiscard = () =>
    startBusy(async () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = null;
      const r = await discardPage(page);
      setConfirm(null);
      if (!r.ok) return setNotice({ tone: "error", text: r.message });
      await reload({ force: true });
      setSelection(null);
      setNotice({ tone: "info", text: r.message });
    });

  useEffect(() => {
    unsaved.current = changes.length > 0;
    saveNow.current = () => { if (!busy && changes.length && status !== "saving") doPublish(false); };
  });

  /* ------------------------------------ render ------------------------------------ */
  const sel = selection?.kind === "section" ? doc.sections.find((s) => s.id === selection.id && !s.deleted) ?? null : null;
  const deviceWidth = DEVICES.find((d) => d.key === device)?.width ?? null;
  // Lo que se ve en la tienda es lo guardado: mientras haya cambios, se avisa que faltan por guardar.
  const statusLabel = status === "invalid" ? "Revisa los campos marcados" : status === "error" ? "No se pudo guardar" : changes.length ? "Cambios sin guardar" : "Todo guardado en la tienda";

  return (
    <LinkTargetsContext.Provider value={props.targets}>
      <div className="teditor" data-testid="theme-editor">
        <h1 className="sr-only">Personalizar tienda</h1>
        <header className="tbar">
          <div className="tbar__start">
            <a href="/admin" className="ticon tbar__exit" aria-label="Salir del editor y volver al panel" title="Salir">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H5v16h5" /><path d="m14 8-4 4 4 4M10 12h10" /></svg>
            </a>
          </div>
          <div className="tbar__center">
            <span className="tbar__theme">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 10h16M10 10v10" /></svg>
              Allister Eyewear
              <span className="tbar__live">Activo</span>
            </span>
            <label className="tbar__page">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1Z" /></svg>
              <span className="sr-only">Página que estás editando</span>
              <select value={page} onChange={(e) => router.push(`/admin/contenido/editor?pagina=${e.target.value}`)} aria-label="Página que estás editando">
                {CMS_PAGES.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </label>
          </div>
          <div className="tbar__end">
            <span className={cn("tstatus", `is-${status}`, changes.length > 0 && status !== "invalid" && status !== "error" && "is-unsaved")} role="status" data-testid="save-status">{statusLabel}</span>
            <div className="tbar__devices" role="group" aria-label="Tamaño de la vista previa">
              {DEVICES.map((d) => (
                <button key={d.key} type="button" className={cn("tdev", device === d.key && "is-on")} aria-pressed={device === d.key} title={d.label} onClick={() => setDevice(d.key)}>
                  <DeviceIcon device={d.key} />
                  <span className="sr-only">{d.label}</span>
                </button>
              ))}
            </div>
            <span className="tbar__hist">
              <button type="button" className="ticon" onClick={undo} disabled={!hist.past.length} title="Deshacer (⌘Z)" aria-label="Deshacer"><svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg></button>
              <button type="button" className="ticon" onClick={redo} disabled={!hist.future.length} title="Rehacer (⇧⌘Z)" aria-label="Rehacer"><svg viewBox="0 0 24 24"><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg></button>
            </span>
            <details className="tbar__more">
              <summary className="ticon" aria-label="Más acciones" title="Más acciones"><svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18" cy="12" r="1" /></svg></summary>
              <div className="tmenu-pop" role="menu">
                <a role="menuitem" href={previewSrc} target="_blank" rel="noopener">Ver en pestaña nueva</a>
                <button role="menuitem" type="button" className="is-danger" disabled={busy || !changes.length} onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); setConfirm({ kind: "discard" }); }}>Descartar cambios</button>
              </div>
            </details>
            <button type="button" className="tbtn" disabled={busy || !changes.length || status === "saving"} onClick={() => doPublish(false)} title="Guardar y mostrar en la tienda (⌘S)">
              {busy ? "Guardando…" : "Guardar"}{changes.length && !busy ? <span className="tbtn__count">{changes.length}</span> : null}
            </button>
          </div>
        </header>

        <aside className="tside" aria-label="Contenido de la página">
          {notice ? (
            <div className="tside__notice">
              <Banner tone={notice.tone}>{notice.text}</Banner>
              <button type="button" className="ticon" aria-label="Cerrar aviso" onClick={() => setNotice(null)}><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
            </div>
          ) : null}
          {selection === null ? (
            <div className="tside__scroll">
              <Group title="Encabezado">
                <Row icon="announce" label="Barra de anuncios" changed={stable(doc.announcement.filter((l) => l.trim())) !== stable(published.announcement)} onClick={() => setSelection({ kind: "announcement" })} />
                <Row icon="menu" label="Menú principal" changed={stable(doc.menus.header) !== stable(publishedMenus.header)} onClick={() => setSelection({ kind: "menu", key: "header" })} />
                <Row icon="phone" label="Menú del celular" changed={stable(doc.menus.mobile) !== stable(publishedMenus.mobile)} onClick={() => setSelection({ kind: "menu", key: "mobile" })} />
                <Row icon="logo" label="Logo y marca" onClick={() => setSelection({ kind: "theme", tab: "marca" })} />
              </Group>
              <Group title={pageInfo.label}>
                <ol className="tsecs" aria-label={`Secciones de ${pageInfo.label}`}>
                  {visible.map((s, i) => (
                    <SectionRow
                      key={s.id}
                      s={s}
                      index={i}
                      count={visible.length}
                      changed={Boolean(meta.get(s.id)?.isNew || (meta.get(s.id)?.published && (stable(s.data) !== stable(meta.get(s.id)?.published?.data) || s.visible !== meta.get(s.id)?.published?.visible)))}
                      invalid={Boolean(errors[s.id])}
                      onOpen={() => setSelection({ kind: "section", id: s.id })}
                      onToggle={() => updateSection(s.id, { visible: !s.visible })}
                      onDuplicate={() => duplicate(s.id)}
                      onDelete={() => remove(s.id)}
                      onNudge={(d) => nudge(s.id, d)}
                      onDropOn={(from) => moveSection(from, s.id)}
                    />
                  ))}
                  {visible.length === 0 ? <li className="tsecs__empty">Esta página no tiene secciones. Agrega una para empezar.</li> : null}
                </ol>
                <button type="button" className="tadd" onClick={() => setLibrary(true)} disabled={busy}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                  Agregar sección
                </button>
              </Group>
              <Group title="Pie de página">
                {(["footer_1", "footer_2", "footer_3"] as const).map((k) => (
                  <Row key={k} icon="menu" label={doc.menus[k].title ? `${MENU_NAME[k]}: ${doc.menus[k].title}` : MENU_NAME[k]} changed={stable(doc.menus[k]) !== stable(publishedMenus[k])} onClick={() => setSelection({ kind: "menu", key: k })} />
                ))}
                <Row icon="logo" label="Frase, redes y contacto" onClick={() => setSelection({ kind: "theme", tab: "marca" })} />
              </Group>
              <Group title="Configuración del tema">
                <Row icon="brand" label="Marca, contacto y políticas" onClick={() => setSelection({ kind: "theme", tab: "marca" })} />
                <Row icon="faq" label="Preguntas frecuentes" onClick={() => setSelection({ kind: "theme", tab: "faq" })} />
                <Row icon="seo" label="SEO (Google y redes)" onClick={() => setSelection({ kind: "theme", tab: "seo" })} />
                <Row icon="history" label="Historial de versiones" onClick={() => setSelection({ kind: "theme", tab: "historial" })} />
              </Group>
              <p className="tside__foot">
                ¿Algo más avanzado? <a href="/admin/contenido?tab=menu" className="link-underline">Formularios clásicos</a>
                {version.at ? <><br />Última publicación: {formatDateTime(version.at)}{version.by ? ` · ${version.by}` : ""}</> : null}
              </p>
            </div>
          ) : (
            <Panel
              title={
                sel ? SECTION_LABEL[sel.type]
                : selection.kind === "menu" ? MENU_NAME[selection.key]
                : selection.kind === "announcement" ? "Barra de anuncios"
                : selection.kind === "group" ? (selection.group === "header" ? "Encabezado" : "Pie de página")
                : selection.kind === "theme" ? { marca: "Marca, contacto y políticas", seo: "SEO", faq: "Preguntas frecuentes", historial: "Historial" }[selection.tab]
                : "Sección"
              }
              onBack={() => setSelection(null)}
            >
              {selection.kind === "section" ? (
                sel ? (
                  <SectionSettings
                    key={sel.id}
                    s={sel}
                    meta={meta.get(sel.id)}
                    errors={errors[sel.id] ?? {}}
                    collections={props.collections}
                    onChange={(data, path) => updateSection(sel.id, { data }, `${sel.id}:${path}`)}
                    onToggle={() => updateSection(sel.id, { visible: !sel.visible })}
                    onDuplicate={() => duplicate(sel.id)}
                    onDelete={() => remove(sel.id)}
                    onWindowSaved={(win) => { setMeta((m) => new Map(m).set(sel.id, { ...(m.get(sel.id) as Meta), ...win })); refreshPreview(); }}
                    // Abrir una diapositiva la muestra en la vista previa (la 1ª del carrusel es la foto principal).
                    onBlockOpen={(path, i) => { if (sel.type === "hero" && path === "slides") send({ source: EDITOR_SOURCE, type: "block", id: sel.id, index: i + 1 }); }}
                  />
                ) : <p className="muted">Esta sección ya no existe.</p>
              ) : selection.kind === "menu" ? (
                <>
                  <p className="tpanel__intro">{selection.key === "header" ? "Los enlaces de la barra superior en computador. La estrella los destaca en dorado." : selection.key === "mobile" ? "El menú que se abre con el botón ☰ en el celular." : "Enlaces de esta columna del pie de página."}</p>
                  <MenuEditor menuKey={selection.key} value={doc.menus[selection.key]} errors={errors[`menu:${selection.key}`] ?? {}} onChange={(v) => commit({ ...doc, menus: { ...doc.menus, [selection.key]: v } }, `menu:${selection.key}`)} />
                </>
              ) : selection.kind === "announcement" ? (
                <AnnouncementEditor lines={doc.announcement} errors={errors.announcement ?? {}} onChange={(lines, field) => commit({ ...doc, announcement: lines }, `ann:${field}`)} />
              ) : selection.kind === "group" ? (
                <div className="tgroup">
                  {selection.group === "header" ? (
                    <>
                      <Row icon="announce" label="Barra de anuncios" onClick={() => setSelection({ kind: "announcement" })} />
                      <Row icon="menu" label="Menú principal" onClick={() => setSelection({ kind: "menu", key: "header" })} />
                      <Row icon="phone" label="Menú del celular" onClick={() => setSelection({ kind: "menu", key: "mobile" })} />
                      <Row icon="logo" label="Logo y marca" onClick={() => setSelection({ kind: "theme", tab: "marca" })} />
                    </>
                  ) : (
                    <>
                      {(["footer_1", "footer_2", "footer_3"] as const).map((k) => <Row key={k} icon="menu" label={MENU_NAME[k]} onClick={() => setSelection({ kind: "menu", key: k })} />)}
                      <Row icon="logo" label="Frase, redes y contacto" onClick={() => setSelection({ kind: "theme", tab: "marca" })} />
                    </>
                  )}
                </div>
              ) : selection.kind === "theme" ? (
                <div className="ttheme">
                  {selection.tab === "historial" ? (
                    <>
                      <p className="tpanel__intro">Versiones anteriores de lo publicado. Restaurar una sección la deja como borrador; preguntas y ajustes se restauran publicados.</p>
                      <HistoryPanel revisions={props.revisions} sections={props.historySections} faqs={props.faqs} />
                    </>
                  ) : selection.tab === "faq" ? (
                    <FaqEditor faqs={doc.faqs} errors={Object.fromEntries(doc.faqs.map((f) => [f.id, errors[f.id] ?? {}]))} busy={busy} onAdd={addFaq} onChange={(faqs, field) => commit({ ...doc, faqs }, field ? `faq:${field}` : undefined)} />
                  ) : (
                    <>
                      <p className="tpanel__intro">Se guardan solos como borrador y se ven en la vista previa; llegan a la tienda al publicar.</p>
                      {(selection.tab === "seo" ? (["seo"] as const) : (["brand", "contact", "socials", "policies"] as const)).map((g) => (
                        <GroupForm key={g} group={g} value={doc.settings[g]} errors={errors[`settings:${g}`] ?? {}} onChange={(v, field) => commit({ ...doc, settings: { ...doc.settings, [g]: v } }, `set:${g}:${field}`)} />
                      ))}
                    </>
                  )}
                </div>
              ) : null}
            </Panel>
          )}
        </aside>

        <main className="tcanvas" aria-label="Vista previa de la tienda">
          <div className={cn("tframe", `tframe--${device}`)} style={deviceWidth ? { width: `${deviceWidth}px` } : undefined}>
            {!frameReady ? <div className="tframe__loading" role="status">Cargando la vista previa…</div> : null}
            <iframe ref={frame} src={previewSrc} title={`Vista previa: ${pageInfo.label}`} data-testid="preview-frame" onLoad={() => setFrameReady(true)} />
          </div>
        </main>

        {library ? <SectionLibrary types={PAGE_TYPES[page === "home" ? "home" : "inner"]} busy={busy} onPick={add} onClose={() => setLibrary(false)} /> : null}
        {confirm ? (
          <ConfirmDialog
            title={confirm.kind === "publish" ? "¿Publicar los cambios?" : confirm.kind === "conflict" ? "Otro administrador publicó" : "¿Descartar los cambios?"}
            confirmLabel={confirm.kind === "publish" ? "Publicar ahora" : confirm.kind === "conflict" ? "Publicar igual" : "Descartar cambios"}
            danger={confirm.kind !== "publish"}
            busy={busy}
            onCancel={() => setConfirm(null)}
            onConfirm={() => (confirm.kind === "discard" ? doDiscard() : doPublish(confirm.kind === "conflict"))}
          >
            {confirm.kind === "conflict" ? (
              <p>{confirm.conflict.by} publicó cambios{confirm.conflict.at ? ` el ${formatDateTime(confirm.conflict.at)}` : ""}, después de que abriste el editor. Si publicas igual, tus cambios reemplazan los suyos en las secciones que ambos tocaron. También puedes cancelar y recargar el editor para ver lo último.</p>
            ) : (
              <>
                <p>{confirm.kind === "publish" ? "Esto se verá en la tienda de inmediato. Antes se guarda la versión actual en el historial." : "Todo vuelve a lo que hoy se ve en la tienda. Las secciones nuevas se borran."}</p>
                <ul className="tconfirm__list">{changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
              </>
            )}
          </ConfirmDialog>
        ) : null}
      </div>
    </LinkTargetsContext.Provider>
  );
}

/* ------------------------------------ piezas ------------------------------------ */

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="tgrp">
      <h2 className="tgrp__title">{title}</h2>
      {children}
    </section>
  );
}

type RowIcon = "announce" | "menu" | "phone" | "logo" | "brand" | "faq" | "seo" | "history";
const ROW_ICON: Record<RowIcon, ReactNode> = {
  announce: <path d="M4 10v4h3l5 4V6L7 10H4zM16 9a4 4 0 0 1 0 6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h10" />,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></>,
  logo: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 14l3-3 3 3 2-2 2 2" /></>,
  brand: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
  faq: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6M12 17h.01" /></>,
  seo: <><circle cx="11" cy="11" r="6" /><path d="m20 20-4.2-4.2" /></>,
  history: <><path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7" /><path d="M4 4v4.7h4.7M12 8v4l3 2" /></>,
};

function Row({ icon, label, onClick, changed = false }: { icon: RowIcon; label: string; onClick: () => void; changed?: boolean }) {
  return (
    <button type="button" className="trow" onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{ROW_ICON[icon]}</svg>
      <span className="trow__label">{label}</span>
      {changed ? <i className="tdot" title="Cambios sin publicar" aria-label="Cambios sin publicar" /> : null}
      <svg viewBox="0 0 24 24" aria-hidden="true" className="trow__chev"><path d="m9 6 6 6-6 6" /></svg>
    </button>
  );
}

function SectionRow({ s, index, count, changed, invalid, onOpen, onToggle, onDuplicate, onDelete, onNudge, onDropOn }: {
  s: DocSection;
  index: number;
  count: number;
  changed: boolean;
  invalid: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onNudge: (d: -1 | 1) => void;
  onDropOn: (fromId: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [over, setOver] = useState(false);
  const wrap = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menu]);
  const name = SECTION_LABEL[s.type];
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const from = e.dataTransfer.getData("text/x-section");
    if (from) onDropOn(from);
  };
  return (
    <li
      ref={wrap}
      className={cn("tsec", !s.visible && "is-hidden", over && "is-over")}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("text/x-section")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      data-testid="editor-section"
      data-section-id={s.id}
    >
      <span className="tgrip" draggable onDragStart={(e) => { e.dataTransfer.setData("text/x-section", s.id); e.dataTransfer.effectAllowed = "move"; }} title="Arrastra para ordenar" aria-hidden="true">
        <svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.4" /><circle cx="15" cy="6" r="1.4" /><circle cx="9" cy="12" r="1.4" /><circle cx="15" cy="12" r="1.4" /><circle cx="9" cy="18" r="1.4" /><circle cx="15" cy="18" r="1.4" /></svg>
      </span>
      <button type="button" className="tsec__open" onClick={onOpen}>
        <SectionGlyph type={s.type} size="sm" />
        <span className="tsec__text">
          <span className="tsec__name">{name}</span>
          {summary(s) ? <span className="tsec__sum">{summary(s)}</span> : null}
        </span>
        {invalid ? <i className="tdot tdot--bad" title="Tiene campos con errores" aria-label="Tiene campos con errores" /> : changed ? <i className="tdot" title="Cambios sin publicar" aria-label="Cambios sin publicar" /> : null}
      </button>
      <button type="button" className={cn("ticon tsec__eye", !s.visible && "is-off")} aria-pressed={!s.visible} aria-label={s.visible ? `Ocultar ${name}` : `Mostrar ${name}`} title={s.visible ? "Ocultar sección" : "Mostrar sección"} onClick={onToggle}>
        {s.visible ? <svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg> : <svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>}
      </button>
      <span className="tsec__more">
        <button type="button" className="ticon" aria-haspopup="menu" aria-expanded={menu} aria-label={`Más opciones: ${name} ${index + 1}`} onClick={() => setMenu((v) => !v)}>
          <svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
        </button>
        {menu ? (
          <span className="tmenu-pop" role="menu">
            <button type="button" role="menuitem" disabled={index === 0} onClick={() => { setMenu(false); onNudge(-1); }}>Subir</button>
            <button type="button" role="menuitem" disabled={index === count - 1} onClick={() => { setMenu(false); onNudge(1); }}>Bajar</button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); onDuplicate(); }}>Duplicar</button>
            <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(false); onDelete(); }}>Eliminar</button>
          </span>
        ) : null}
      </span>
    </li>
  );
}

function Panel({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="tpanel">
      <div className="tpanel__head">
        <button type="button" className="ticon" onClick={onBack} aria-label="Volver a la lista"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6" /></svg></button>
        <h2 className="tpanel__title">{title}</h2>
      </div>
      <div className="tpanel__body">{children}</div>
    </div>
  );
}

const toLocal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : "");

function SectionSettings({ s, meta, errors, collections, onChange, onToggle, onDuplicate, onDelete, onWindowSaved, onBlockOpen }: {
  s: DocSection;
  meta: Meta | undefined;
  errors: Errors;
  collections: Option[];
  onChange: (data: unknown, path: string) => void;
  onToggle: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onWindowSaved: (win: { starts_at: string | null; ends_at: string | null }) => void;
  onBlockOpen?: (path: string, index: number) => void;
}) {
  const [win, setWin] = useState({ starts_at: toLocal(meta?.starts_at ?? null), ends_at: toLocal(meta?.ends_at ?? null) });
  const [winMsg, setWinMsg] = useState<CmsResult | null>(null);
  const [pending, start] = useTransition();
  const lastPath = useRef("");
  return (
    <div className="tsettings">
      <p className="tpanel__intro">{SECTION_DESCRIPTION[s.type]} Los cambios se guardan solos como borrador.</p>
      {!s.visible ? <Banner tone="warn">Esta sección está oculta. <button type="button" className="link-underline" onClick={onToggle}>Mostrarla</button></Banner> : null}
      <form
        className="cms-form"
        noValidate
        onSubmit={(e) => e.preventDefault()}
        onFocus={(e) => { lastPath.current = (e.target as HTMLElement).id || ""; }}
      >
        <BlockOpenContext.Provider value={onBlockOpen ?? null}>
          <ObjectEditor fields={SECTION_FORMS[s.type]} value={s.data} onChange={(v) => onChange(v, lastPath.current)} errors={errors} path="" collections={collections} idPrefix={`t-${s.id.slice(0, 6)}`} />
        </BlockOpenContext.Provider>
      </form>
      <details className="cms-tokens">
        <summary>Variables que se actualizan solas</summary>
        <dl>{TOKEN_HELP.map(([k, v]) => <div key={k}><dt><code>{k}</code></dt><dd>{v}</dd></div>)}</dl>
      </details>
      <details className="tsched">
        <summary>Programar (mostrar solo entre fechas)</summary>
        <div className="field-group">
          <label className="field-label" htmlFor={`w-a-${s.id}`}>Desde</label>
          <input id={`w-a-${s.id}`} type="datetime-local" className="input" value={win.starts_at} onChange={(e) => setWin((w) => ({ ...w, starts_at: e.target.value }))} />
        </div>
        <div className={cn("field-group", !winMsg?.ok && winMsg?.fieldErrors?.ends_at && "has-error")}>
          <label className="field-label" htmlFor={`w-b-${s.id}`}>Hasta</label>
          <input id={`w-b-${s.id}`} type="datetime-local" className="input" value={win.ends_at} onChange={(e) => setWin((w) => ({ ...w, ends_at: e.target.value }))} />
        </div>
        <p className="field-msg">Hora de Chile. Vacío = siempre. Se aplica al guardar las fechas.</p>
        {winMsg ? <p className={cn("field-msg", winMsg.ok ? "field-msg--ok" : "field-msg--error")} role="status">{winMsg.message}</p> : null}
        <button
          type="button"
          className="chip chip--sm"
          disabled={pending}
          onClick={() => start(async () => {
            const payload = { starts_at: fromLocal(win.starts_at), ends_at: fromLocal(win.ends_at) };
            const r = await setSectionWindow(s.id, payload);
            setWinMsg(r);
            if (r.ok) onWindowSaved({ starts_at: payload.starts_at || null, ends_at: payload.ends_at || null });
          })}
        >
          Guardar fechas
        </button>
      </details>
      <div className="tsettings__foot">
        <button type="button" className="tlink" onClick={onToggle}>{s.visible ? "Ocultar sección" : "Mostrar sección"}</button>
        <button type="button" className="tlink" onClick={onDuplicate}>Duplicar</button>
        <button type="button" className="tlink tlink--danger" onClick={onDelete}>Eliminar sección</button>
      </div>
    </div>
  );
}

function SectionLibrary({ types, busy, onPick, onClose }: { types: SectionType[]; busy: boolean; onPick: (t: SectionType) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="tlib" aria-labelledby="tlib-title" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="tlib__head">
        <div>
          <h2 id="tlib-title" className="tlib__title">Agregar sección</h2>
          <p className="muted">Se agrega al final como borrador; luego la arrastras donde quieras.</p>
        </div>
        <button type="button" className="ticon" onClick={onClose} aria-label="Cerrar"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
      </div>
      <ul className="tlib__grid">
        {types.map((t) => (
          <li key={t}>
            <button type="button" className="tlib__card" disabled={busy} onClick={() => onPick(t)}>
              <span className="tlib__thumb"><SectionGlyph type={t} /></span>
              <strong>{SECTION_LABEL[t]}</strong>
              <span>{SECTION_DESCRIPTION[t]}</span>
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}

function ConfirmDialog({ title, confirmLabel, danger, busy, onCancel, onConfirm, children }: { title: string; confirmLabel: string; danger: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="tconfirm" aria-labelledby="tconfirm-title" onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      <h2 id="tconfirm-title" className="tconfirm__title">{title}</h2>
      <div className="tconfirm__body">{children}</div>
      <div className="tconfirm__btns">
        <button type="button" className="tbtn tbtn--ghost" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className={cn("tbtn", danger && "tbtn--danger")} onClick={onConfirm} disabled={busy} aria-busy={busy}>{busy ? "Un momento…" : confirmLabel}</button>
      </div>
    </dialog>
  );
}

function DeviceIcon({ device }: { device: Device }) {
  if (device === "desktop") return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M8 20h8M12 16v4" /></svg>;
  if (device === "tablet") return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M11 18h2" /></svg>;
  return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></svg>;
}
