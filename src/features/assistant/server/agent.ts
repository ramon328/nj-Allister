import "server-only";
import { streamChat, type ChatMessage, type StreamEvent } from "@/lib/ai/deepseek";
import type { SessionProfile } from "@/lib/auth/session";
import { toolLabel, type AssistantEvent } from "../types";
import { toDefinitions, type AnyTool, type ToolCtx } from "./define";
import { systemPrompt } from "./prompt";
import { saveProposal } from "./store";
import { readTools } from "./tools-read";
import { writeTools } from "./tools-write";
import { cmsReadTools, cmsWriteTools } from "./tools-cms";
import { metaReadTools } from "./tools-meta";
import { calendarReadTools, calendarWriteTools } from "./tools-calendar";
import { moreReadTools, moreWriteTools } from "./tools-more";
import { extraReadTools, extraWriteTools } from "./tools-extra";

export const TOOLS: AnyTool[] = [...readTools, ...moreReadTools, ...cmsReadTools, ...metaReadTools, ...calendarReadTools, ...extraReadTools, ...writeTools, ...moreWriteTools, ...cmsWriteTools, ...calendarWriteTools, ...extraWriteTools];
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
export const findTool = (name: string): AnyTool | undefined => BY_NAME.get(name);
const DEFINITIONS = toDefinitions(TOOLS);

const MAX_STEPS = 6; // rondas modelo → herramientas por mensaje
const MAX_PROPOSALS = 3; // propuestas por mensaje
const MAX_TOOL_RESULT = 12_000; // caracteres por resultado
const MAX_HISTORY = 24; // mensajes previos que se envían
const MAX_HISTORY_CHARS = 40_000;

export type HistoryMessage = { role: "user" | "assistant"; content: string };

/** Recorta la conversación: últimos mensajes y un tope de caracteres (se descartan los más antiguos). */
export function capHistory(messages: HistoryMessage[]): HistoryMessage[] {
  let out = messages.slice(-MAX_HISTORY);
  while (out.length > 1 && out.reduce((n, m) => n + m.content.length, 0) > MAX_HISTORY_CHARS) out = out.slice(1);
  // Que empiece por un mensaje del usuario.
  while (out.length > 1 && out[0].role !== "user") out = out.slice(1);
  return out;
}

const maskEmails = (s: string) => s.replace(/([\w.+-]{1,2})[\w.+-]*@([\w-]+\.[\w.-]+)/g, "$1***@$2");

function clipJson(value: unknown): string {
  const s = JSON.stringify(value ?? null);
  return s.length > MAX_TOOL_RESULT ? `${s.slice(0, MAX_TOOL_RESULT)}… [resultado recortado: pide un filtro más acotado]` : s;
}

async function runTool(tool: AnyTool | undefined, name: string, rawArgs: string, callId: string, ctx: ToolCtx, state: { proposals: number }, emit: (e: AssistantEvent) => void): Promise<unknown> {
  if (!tool) return { error: `Herramienta desconocida: ${name}` };
  let args: unknown;
  try {
    args = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return { error: "Los argumentos no son JSON válido." };
  }
  const label = toolLabel(name);

  if (tool.kind === "read") {
    emit({ type: "tool", callId, name, label, status: "running" });
    try {
      const result = await tool.run(args, ctx);
      const failed = typeof result === "object" && result !== null && "error" in result;
      emit({ type: "tool", callId, name, label, status: failed ? "error" : "ok" });
      return result;
    } catch (e) {
      console.error("[asistente] herramienta", name, e instanceof Error ? e.message : e);
      emit({ type: "tool", callId, name, label, status: "error", detail: "No se pudo consultar." });
      return { error: "No se pudo consultar. Intenta de nuevo." };
    }
  }

  if (state.proposals >= MAX_PROPOSALS) return { error: `Máximo ${MAX_PROPOSALS} propuestas por mensaje. Pide al usuario que confirme o cancele las actuales primero.` };
  emit({ type: "tool", callId, name, label, status: "running" });
  try {
    const prepared = await tool.prepare(args, ctx);
    if ("error" in prepared) {
      emit({ type: "tool", callId, name, label, status: "error", detail: prepared.error });
      return { error: prepared.error };
    }
    const proposal = await saveProposal(ctx.me, name, prepared);
    state.proposals++;
    emit({ type: "tool", callId, name, label, status: "ok" });
    emit({ type: "proposal", proposal });
    return {
      estado: "propuesta_creada",
      propuesta_id: proposal.id,
      resumen: proposal.summary,
      // Lo mismo que ve el admin en la tarjeta (sin correos completos), para describirlo con exactitud.
      vista_previa: maskEmails(JSON.stringify(proposal.preview)).slice(0, 4000),
      nota: "NO está aplicado. El usuario debe revisar la tarjeta y presionar Confirmar (vence en 10 minutos). Tú no puedes ejecutarla.",
    };
  } catch (e) {
    console.error("[asistente] propuesta", name, e instanceof Error ? e.message : e);
    emit({ type: "tool", callId, name, label, status: "error", detail: "No se pudo preparar la propuesta." });
    return { error: "No se pudo preparar la propuesta. Intenta de nuevo." };
  }
}

/**
 * Una vuelta de conversación: el modelo responde, usa herramientas de lectura y crea propuestas
 * de escritura (nunca las ejecuta). Emite eventos para el stream SSE.
 */
export async function runAssistant(opts: { me: SessionProfile; history: HistoryMessage[]; signal: AbortSignal; emit: (e: AssistantEvent) => void }): Promise<void> {
  const ctx: ToolCtx = { me: opts.me };
  const messages: ChatMessage[] = [{ role: "system", content: systemPrompt(opts.me) }, ...capHistory(opts.history)];
  const state = { proposals: 0 };
  let wroteText = false;
  let usageTotal = 0;

  for (let step = 0; step < MAX_STEPS; step++) {
    let done: Extract<StreamEvent, { type: "done" }> | null = null;
    let stepHasText = false;
    for await (const ev of streamChat({ messages, tools: DEFINITIONS, signal: opts.signal })) {
      if (ev.type === "text") {
        if (!stepHasText && wroteText) opts.emit({ type: "text", delta: "\n\n" });
        stepHasText = true;
        opts.emit({ type: "text", delta: ev.delta });
      } else done = ev;
    }
    if (stepHasText) wroteText = true;
    if (!done) break;
    usageTotal += done.usage?.total_tokens ?? 0;
    if (!done.toolCalls.length) {
      if (!wroteText) opts.emit({ type: "text", delta: "Listo." });
      break;
    }
    messages.push({ role: "assistant", content: done.content || null, tool_calls: done.toolCalls });
    for (const call of done.toolCalls) {
      const result = await runTool(BY_NAME.get(call.function.name), call.function.name, call.function.arguments, call.id, ctx, state, opts.emit);
      messages.push({ role: "tool", tool_call_id: call.id, content: clipJson(result) });
    }
    if (step === MAX_STEPS - 1) opts.emit({ type: "text", delta: "\n\nMe detuve porque la consulta necesitó demasiados pasos. ¿Puedes acotarla?" });
  }
  if (usageTotal) console.log(`[asistente] ${opts.me.email} tokens=${usageTotal} propuestas=${state.proposals}`);
}
