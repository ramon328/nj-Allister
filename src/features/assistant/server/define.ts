import "server-only";
import { z } from "zod";
import type { SessionProfile } from "@/lib/auth/session";
import type { Json } from "@/lib/supabase/database.types";
import type { JsonSchema, ToolDefinition } from "@/lib/ai/deepseek";
import type { PreviewBlock } from "../types";

export type ToolCtx = { me: SessionProfile };

/** Resultado de preparar una escritura: lo que se muestra y lo que se ejecutará al confirmar. */
export type Prepared<P> = { summary: string; preview: PreviewBlock[]; payload: P };
export type PrepareResult<P> = Prepared<P> | { error: string };
export type ExecResult = { ok: boolean; message: string; details?: Json };

export type ReadTool = {
  kind: "read";
  name: string;
  description: string;
  parameters: JsonSchema;
  run: (raw: unknown, ctx: ToolCtx) => Promise<unknown>;
};

export type WriteTool = {
  kind: "write";
  name: string;
  description: string;
  parameters: JsonSchema;
  superadminOnly: boolean;
  prepare: (raw: unknown, ctx: ToolCtx) => Promise<PrepareResult<Json>>;
  execute: (rawPayload: unknown, ctx: ToolCtx) => Promise<ExecResult>;
};

export type AnyTool = ReadTool | WriteTool;

/** Error de validación legible para el modelo (para que corrija o pregunte). */
export function zodMessage(e: z.ZodError): string {
  return e.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "args"}: ${i.message}`)
    .join("; ");
}

function toParameters(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;
  delete json.$schema;
  return json;
}

export function defineRead<S extends z.ZodType>(def: { name: string; description: string; schema: S; run: (args: z.output<S>, ctx: ToolCtx) => Promise<unknown> }): ReadTool {
  return {
    kind: "read",
    name: def.name,
    description: def.description,
    parameters: toParameters(def.schema),
    run: async (raw, ctx) => {
      const parsed = def.schema.safeParse(raw ?? {});
      if (!parsed.success) return { error: `Argumentos inválidos: ${zodMessage(parsed.error)}` };
      return def.run(parsed.data, ctx);
    },
  };
}

export function defineWrite<S extends z.ZodType, P extends z.ZodType>(def: {
  name: string;
  description: string;
  schema: S;
  payload: P;
  superadminOnly?: boolean;
  prepare: (args: z.output<S>, ctx: ToolCtx) => Promise<PrepareResult<z.output<P>>>;
  execute: (payload: z.output<P>, ctx: ToolCtx) => Promise<ExecResult>;
}): WriteTool {
  return {
    kind: "write",
    name: def.name,
    description: def.description,
    parameters: toParameters(def.schema),
    superadminOnly: def.superadminOnly ?? false,
    prepare: async (raw, ctx) => {
      if (def.superadminOnly && ctx.me.role !== "superadmin") return { error: "Solo un superadmin puede hacer esto." };
      const parsed = def.schema.safeParse(raw ?? {});
      if (!parsed.success) return { error: `Argumentos inválidos: ${zodMessage(parsed.error)}` };
      const r = await def.prepare(parsed.data, ctx);
      if ("error" in r) return r;
      // Se guarda como JSON: se valida de nuevo al ejecutar.
      return { summary: r.summary, preview: r.preview, payload: JSON.parse(JSON.stringify(r.payload)) as Json };
    },
    execute: async (rawPayload, ctx) => {
      if (def.superadminOnly && ctx.me.role !== "superadmin") return { ok: false, message: "Solo un superadmin puede hacer esto." };
      const parsed = def.payload.safeParse(rawPayload);
      if (!parsed.success) return { ok: false, message: `La propuesta no es válida: ${zodMessage(parsed.error)}` };
      return def.execute(parsed.data, ctx);
    },
  };
}

export function toDefinitions(tools: AnyTool[]): ToolDefinition[] {
  return tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
}
