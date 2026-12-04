import { confirmRequestSchema, type ConfirmResponse } from "@/features/assistant/types";
import { guardAdminApi, rateAllow, tooMany } from "@/features/assistant/server/guard";
import { findTool } from "@/features/assistant/server/agent";
import { audit, claimProposal, finishProposal } from "@/features/assistant/server/store";
import type { ExecResult } from "@/features/assistant/server/define";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const reply = (body: ConfirmResponse, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Única puerta para ejecutar una propuesta del asistente: la decide el admin con un clic.
 * Re-verifica sesión y rol, toma la propuesta de forma atómica (mismo admin, pendiente, sin vencer)
 * y la ejecuta con las server actions del panel, que vuelven a validar todo. Queda en auditoría.
 */
export async function POST(request: Request) {
  const guard = await guardAdminApi(request);
  if (!guard.ok) return guard.response;
  const { me } = guard;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const parsed = confirmRequestSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Solicitud inválida." }, { status: 400 });
  const { id, decision } = parsed.data;

  if (!(await rateAllow(`asistente-ok:${me.id}`, 30, 10, 2000))) return tooMany("Demasiadas confirmaciones seguidas. Espera unos minutos.");

  const unavailable = () => reply({ ok: false, status: "unavailable", message: "Esta propuesta ya no está disponible: venció (10 min), ya se decidió o es de otra sesión. Pide una nueva." }, 409);

  if (decision === "cancelar") {
    const row = await claimProposal(id, me, "cancelled");
    return row ? reply({ ok: true, status: "cancelled", message: "Propuesta cancelada. No se hizo ningún cambio." }) : unavailable();
  }

  const row = await claimProposal(id, me, "running");
  if (!row) return unavailable();
  const tool = findTool(row.tool);

  let result: ExecResult;
  if (!tool || tool.kind !== "write") {
    result = { ok: false, message: "Acción desconocida." };
  } else {
    try {
      result = await tool.execute(row.payload, { me });
    } catch (e) {
      console.error("[asistente] ejecutar", row.tool, e instanceof Error ? e.message : e);
      result = { ok: false, message: e instanceof Error && e.message === "forbidden" ? "No tienes permiso para esta acción." : "No se pudo completar el cambio." };
    }
  }
  await finishProposal(row.id, result);
  await audit(me, row, result);
  return reply({ ok: result.ok, status: result.ok ? "confirmed" : "failed", message: result.message });
}
