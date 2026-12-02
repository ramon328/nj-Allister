import "server-only";
import { SseParser } from "./sse";

/**
 * Cliente mínimo de DeepSeek (API compatible con OpenAI: /chat/completions) con fetch.
 * Streaming SSE + tool calling. La clave vive solo en el servidor (DEEPSEEK_API_KEY).
 * Modelo: DEEPSEEK_MODEL o "deepseek-flash" ("deepseek-chat" es un alias heredado del mismo modelo).
 */

const BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-flash";
const CONNECT_TIMEOUT_MS = 20_000;
const IDLE_TIMEOUT_MS = 30_000;

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type JsonSchema = { [key: string]: unknown };
export type ToolDefinition = { type: "function"; function: { name: string; description: string; parameters: JsonSchema } };

export type Usage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };

export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "done"; finishReason: string | null; content: string; toolCalls: ToolCall[]; usage: Usage | null };

export class DeepSeekError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: "config" | "auth" | "balance" | "rate_limit" | "bad_request" | "server" | "timeout" | "network",
  ) {
    super(message);
    this.name = "DeepSeekError";
  }
}

export function deepseekConfigured(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY);
}

/** Texto en español para mostrar en el panel (nunca expone la clave ni detalles internos). */
export function deepseekErrorMessage(e: unknown): string {
  if (!(e instanceof DeepSeekError)) return "El asistente tuvo un problema. Intenta de nuevo.";
  switch (e.code) {
    case "config":
      return "El asistente no está configurado: falta DEEPSEEK_API_KEY en el servidor.";
    case "auth":
      return "DeepSeek rechazó la clave (DEEPSEEK_API_KEY). Revísala en Vercel.";
    case "balance":
      return "La cuenta de DeepSeek no tiene saldo. Recárgala para seguir usando el asistente.";
    case "rate_limit":
      return "DeepSeek está limitando las consultas. Espera unos segundos e intenta de nuevo.";
    case "timeout":
      return "DeepSeek tardó demasiado en responder. Intenta de nuevo.";
    case "bad_request":
      return "No se pudo procesar la conversación. Empieza una conversación nueva.";
    default:
      return "DeepSeek no está disponible en este momento. Intenta en unos minutos.";
  }
}

type ChunkDelta = {
  content?: string | null;
  tool_calls?: Array<{ index: number; id?: string; type?: "function"; function?: { name?: string; arguments?: string } }>;
};
type Chunk = { choices?: Array<{ delta?: ChunkDelta; finish_reason?: string | null }>; usage?: Usage | null };

function classify(status: number): DeepSeekError["code"] {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "balance";
  if (status === 429) return "rate_limit";
  if (status === 400 || status === 422) return "bad_request";
  return "server";
}

/**
 * Llama a /chat/completions en streaming. Emite deltas de texto y, al final, un evento `done`
 * con el texto completo y las tool calls ya ensambladas.
 */
export async function* streamChat(opts: {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  temperature?: number;
  maxTokens?: number;
}): AsyncGenerator<StreamEvent> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new DeepSeekError("DEEPSEEK_API_KEY missing", null, "config");

  // Un solo controlador: cancela si el usuario corta, si no conecta a tiempo o si el stream se queda mudo.
  const ctrl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  let timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, CONNECT_TIMEOUT_MS);
  const resetIdle = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, IDLE_TIMEOUT_MS);
  };

  try {
    let res: Response;
    try {
      res = await fetch(`${BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, Accept: "text/event-stream" },
        body: JSON.stringify({
          model: process.env.DEEPSEEK_MODEL || DEFAULT_MODEL,
          messages: opts.messages,
          tools: opts.tools?.length ? opts.tools : undefined,
          tool_choice: opts.tools?.length ? "auto" : undefined,
          // Respuestas rápidas: sin modo "thinking" (además evita reenviar reasoning_content entre turnos).
          thinking: { type: "disabled" },
          temperature: opts.temperature ?? 0.3,
          max_tokens: opts.maxTokens ?? 2048,
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal: ctrl.signal,
        cache: "no-store",
      });
    } catch (e) {
      if (timedOut) throw new DeepSeekError("connect timeout", null, "timeout");
      if (opts.signal?.aborted) throw e;
      throw new DeepSeekError(e instanceof Error ? e.message : "network error", null, "network");
    }

    if (!res.ok || !res.body) {
      let detail = "";
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        detail = body.error?.message ?? "";
      } catch {
        // cuerpo no JSON
      }
      throw new DeepSeekError(`DeepSeek ${res.status}${detail ? `: ${detail}` : ""}`, res.status, classify(res.status));
    }

    resetIdle();
    const parser = new SseParser();
    const decoder = new TextDecoder();
    const reader = res.body.getReader();
    let content = "";
    let finishReason: string | null = null;
    let usage: Usage | null = null;
    const calls = new Map<number, ToolCall>();

    const handle = function* (data: string): Generator<StreamEvent> {
      if (data === "[DONE]") return;
      let chunk: Chunk;
      try {
        chunk = JSON.parse(data) as Chunk;
      } catch {
        return;
      }
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const d = choice.delta;
      if (d?.content) {
        content += d.content;
        yield { type: "text", delta: d.content };
      }
      for (const tc of d?.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.function.name += tc.function.name;
        if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
        calls.set(tc.index, cur);
      }
    };

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        resetIdle();
        for (const data of parser.push(decoder.decode(value, { stream: true }))) yield* handle(data);
      }
      for (const data of parser.flush()) yield* handle(data);
    } catch (e) {
      if (timedOut) throw new DeepSeekError("idle timeout", null, "timeout");
      throw e;
    }

    const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => c).filter((c) => c.function.name);
    yield { type: "done", finishReason, content, toolCalls, usage };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
