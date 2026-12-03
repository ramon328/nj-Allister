/* Mensajes entre el editor (/admin/contenido/editor) y la vista previa en el iframe.
   Mismo origen siempre: cada lado descarta mensajes de otro origen o sin esta marca. */

export const EDITOR_SOURCE = "allister-editor";
export const PREVIEW_SOURCE = "allister-preview";

export type PreviewGroup = "announcement" | "header" | "footer";
export type PreviewTarget = { kind: "section"; id: string } | { kind: "group"; group: PreviewGroup };

/**
 * Cambio optimista que la vista previa aplica al DOM al tiro (sin esperar al servidor):
 * texto que se reemplaza, foto que cambia, sección que se oculta/muestra y orden de secciones.
 * Si no encuentra qué cambiar no hace nada: el refresco del servidor lo pinta igual.
 */
export type PreviewOp =
  | { kind: "text"; scope: PreviewTarget; from: string; to: string }
  | { kind: "src"; scope: PreviewTarget; from: string; to: string }
  | { kind: "visible"; id: string; visible: boolean }
  | { kind: "order"; ids: string[] };

/* `seq` numera los cambios del editor. "refresh" lleva el último `seq` ya guardado (lo que el
   servidor va a pintar) y el orden de secciones guardado: al llegar el render nuevo, la vista
   previa vuelve a aplicar solo los cambios posteriores, así nada "parpadea" hacia atrás. */
export type EditorMessage =
  | { source: typeof EDITOR_SOURCE; type: "refresh"; seq: number; order: string[] }
  | { source: typeof EDITOR_SOURCE; type: "patch"; seq: number; ops: PreviewOp[] }
  | { source: typeof EDITOR_SOURCE; type: "select"; target: PreviewTarget | null }
  /** Muestra un bloque de la sección (p. ej. la diapositiva que se está editando del carrusel). */
  | { source: typeof EDITOR_SOURCE; type: "block"; id: string; index: number };

/** Botones de la barrita flotante sobre la sección elegida en la vista previa (como en Shopify). */
export type SectionAction = "duplicate" | "toggle" | "delete";
export const SECTION_ACTIONS: readonly SectionAction[] = ["duplicate", "toggle", "delete"];

export type PreviewMessage =
  | { source: typeof PREVIEW_SOURCE; type: "ready"; path: string }
  | { source: typeof PREVIEW_SOURCE; type: "select"; target: PreviewTarget }
  | { source: typeof PREVIEW_SOURCE; type: "action"; id: string; action: SectionAction };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function isEditorMessage(v: unknown): v is EditorMessage {
  return isObj(v) && v.source === EDITOR_SOURCE && (v.type === "refresh" || v.type === "patch" || v.type === "select" || (v.type === "block" && typeof v.id === "string" && typeof v.index === "number"));
}
export function isPreviewMessage(v: unknown): v is PreviewMessage {
  if (!isObj(v) || v.source !== PREVIEW_SOURCE) return false;
  if (v.type === "action") return typeof v.id === "string" && SECTION_ACTIONS.includes(v.action as SectionAction);
  return v.type === "ready" || v.type === "select";
}

export const sameTarget = (a: PreviewTarget | null, b: PreviewTarget | null) =>
  Boolean(a && b && a.kind === b.kind && (a.kind === "section" ? a.id === (b as { id: string }).id : a.group === (b as { group: string }).group));
