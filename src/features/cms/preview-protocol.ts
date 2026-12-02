/* Mensajes entre el editor (/admin/contenido/editor) y la vista previa en el iframe.
   Mismo origen siempre: cada lado descarta mensajes de otro origen o sin esta marca. */

export const EDITOR_SOURCE = "allister-editor";
export const PREVIEW_SOURCE = "allister-preview";

export type PreviewGroup = "announcement" | "header" | "footer";
export type PreviewTarget = { kind: "section"; id: string } | { kind: "group"; group: PreviewGroup };

export type EditorMessage =
  | { source: typeof EDITOR_SOURCE; type: "refresh" }
  | { source: typeof EDITOR_SOURCE; type: "select"; target: PreviewTarget | null };

export type PreviewMessage =
  | { source: typeof PREVIEW_SOURCE; type: "ready"; path: string }
  | { source: typeof PREVIEW_SOURCE; type: "select"; target: PreviewTarget };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function isEditorMessage(v: unknown): v is EditorMessage {
  return isObj(v) && v.source === EDITOR_SOURCE && (v.type === "refresh" || v.type === "select");
}
export function isPreviewMessage(v: unknown): v is PreviewMessage {
  return isObj(v) && v.source === PREVIEW_SOURCE && (v.type === "ready" || v.type === "select");
}

export const sameTarget = (a: PreviewTarget | null, b: PreviewTarget | null) =>
  Boolean(a && b && a.kind === b.kind && (a.kind === "section" ? a.id === (b as { id: string }).id : a.group === (b as { group: string }).group));
