import { deepseekConfigured, deepseekErrorMessage } from "@/lib/ai/deepseek";
import { sseEvent } from "@/lib/ai/sse";
import { chatRequestSchema, type AssistantEvent } from "@/features/assistant/types";
import { guardAdminApi, rateAllow, tooMany } from "@/features/assistant/server/guard";
import { isAllowedImageUrl } from "@/features/assistant/server/helpers";
import { runAssistant, type HistoryMessage } from "@/features/assistant/server/agent";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bad = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Chat del asistente del panel. Solo admin/superadmin (verificado en cada request).
 * Responde un stream SSE de AssistantEvent. Las escrituras salen como propuestas: se ejecutan
 * únicamente con POST /api/admin/asistente/confirmar.
 */
export async function POST(request: Request) {
  const guard = await guardAdminApi(request);
  if (!guard.ok) return guard.response;
  const { me } = guard;

  if (!deepseekConfigured()) return bad(503, "El asistente no está configurado: falta DEEPSEEK_API_KEY en el servidor.");
  if (Number(request.headers.get("content-length") ?? 0) > 400_000) return bad(413, "La conversación es demasiado larga. Empieza una nueva.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad(400, "JSON inválido.");
  }
  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) return bad(400, parsed.error.issues[0]?.message ?? "Solicitud inválida.");
  const { messages, attachments } = parsed.data;
  if (attachments.some((a) => !isAllowedImageUrl(a.url) || !a.url.includes("/productos/asistente/"))) return bad(400, "Adjunto inválido.");

  if (!(await rateAllow(`asistente:${me.id}`, 20, 10, 3000))) return tooMany("Demasiadas consultas seguidas al asistente. Espera unos minutos.");

  const history: HistoryMessage[] = messages.map((m) => ({ role: m.role, content: m.content }));
  if (attachments.length) {
    const last = history[history.length - 1];
    const list = attachments.map((a, i) => `${i + 1}. ${a.name || "foto"}: ${a.url}`).join("\n");
    last.content = `${last.content}\n\n[Fotos adjuntas por el usuario]\n${list}`;
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (e: AssistantEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(sseEvent(e)));
        } catch {
          open = false;
        }
      };
      try {
        await runAssistant({ me, history, signal: request.signal, emit });
      } catch (e) {
        if (!request.signal.aborted) {
          console.error("[asistente]", e instanceof Error ? e.message : e);
          emit({ type: "error", message: deepseekErrorMessage(e) });
        }
      }
      emit({ type: "done" });
      if (open) {
        open = false;
        try {
          controller.close();
        } catch {
          // ya cerrado por el cliente
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
