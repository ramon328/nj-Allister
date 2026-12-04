import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { AdminAssistantActionRow, Json } from "@/lib/supabase/database.types";
import type { SessionProfile } from "@/lib/auth/session";
import { toolLabel, type HistoryItem, type PreviewBlock, type Proposal } from "../types";
import type { ExecResult } from "./define";

/** Vigencia de una propuesta: pasado esto ya no se puede confirmar. */
export const PROPOSAL_TTL_MS = 10 * 60_000;

/** Guarda la propuesta del modelo en el servidor, ligada al admin. El cliente solo recibe el id. */
export async function saveProposal(me: SessionProfile, tool: string, prepared: { summary: string; preview: PreviewBlock[]; payload: Json }): Promise<Proposal> {
  const expiresAt = new Date(Date.now() + PROPOSAL_TTL_MS).toISOString();
  const { data, error } = await createAdminClient()
    .from("admin_assistant_actions")
    .insert({ user_id: me.id, tool, payload: prepared.payload, summary: prepared.summary.slice(0, 300), preview: prepared.preview as unknown as Json, expires_at: expiresAt })
    .select("id")
    .single();
  if (error || !data) throw new Error(`No se pudo guardar la propuesta: ${error?.message ?? "sin datos"}`);
  return { id: data.id, tool, title: toolLabel(tool), summary: prepared.summary, preview: prepared.preview, expiresAt };
}

/**
 * Toma la propuesta para decidirla: solo si es del mismo admin, sigue pendiente y no venció.
 * El update condicional la marca 'running' (o 'cancelled') en un solo paso: nunca se ejecuta dos veces.
 */
export async function claimProposal(id: string, me: SessionProfile, decision: "running" | "cancelled"): Promise<AdminAssistantActionRow | null> {
  const { data } = await createAdminClient()
    .from("admin_assistant_actions")
    .update({ status: decision, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", me.id)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .select("*")
    .maybeSingle();
  return data;
}

export async function finishProposal(id: string, result: ExecResult): Promise<void> {
  await createAdminClient()
    .from("admin_assistant_actions")
    .update({ status: result.ok ? "confirmed" : "failed", result: { ok: result.ok, message: result.message, details: result.details ?? null } })
    .eq("id", id);
}

/** Registro de auditoría de cada escritura ejecutada (también las fallidas). */
export async function audit(me: SessionProfile, action: AdminAssistantActionRow, result: ExecResult): Promise<void> {
  const { error } = await createAdminClient()
    .from("admin_audit_log")
    .insert({
      user_id: me.id,
      user_email: me.email,
      source: "asistente",
      tool: action.tool,
      action_id: action.id,
      summary: action.summary,
      args: action.payload,
      ok: result.ok,
      result: { message: result.message, details: result.details ?? null },
    });
  if (error) console.error("[asistente] auditoría", error.message);
}

/** Historial para el panel (con la sesión del admin: RLS admin-read). */
export async function listHistory(limit = 40): Promise<HistoryItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("admin_audit_log").select("id, created_at, user_email, tool, summary, ok, result").order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => {
    const res = r.result && typeof r.result === "object" && !Array.isArray(r.result) ? r.result : {};
    return { id: r.id, createdAt: r.created_at, userEmail: r.user_email, tool: r.tool, label: toolLabel(r.tool), summary: r.summary, ok: r.ok, message: typeof res.message === "string" ? res.message : "" };
  });
}
