import { guardAdminApi } from "@/features/assistant/server/guard";
import { listHistory } from "@/features/assistant/server/store";

export const dynamic = "force-dynamic";

/** Cambios ejecutados desde el asistente (auditoría), más recientes primero. */
export async function GET(request: Request) {
  const guard = await guardAdminApi(request);
  if (!guard.ok) return guard.response;
  try {
    return Response.json({ items: await listHistory(40) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[asistente] historial", e instanceof Error ? e.message : e);
    return Response.json({ error: "No se pudo cargar el historial." }, { status: 500 });
  }
}
