import { z } from "zod";
import { guardAdminApi, rateAllow, tooMany } from "@/features/assistant/server/guard";
import { runShopifySync } from "@/features/shopify-sync/run";
import type { SyncProgress } from "@/features/shopify-sync/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const bodySchema = z.object({ dryRun: z.boolean().optional().default(false) });

/**
 * "Sincronizar con Shopify" desde el panel. Solo admin/superadmin (verificado en cada request, mismo origen).
 * Responde NDJSON: una línea por evento de progreso y al final {type:"done", report}.
 * Si el navegador se cierra, la sincronización sigue hasta terminar (no se corta a medias).
 */
export async function POST(request: Request) {
  const guard = await guardAdminApi(request);
  if (!guard.ok) return guard.response;
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Solicitud inválida." }, { status: 400 });
  if (!(await rateAllow(`shopify-sync:${guard.me.id}`, 6, 10, 60))) return tooMany("Demasiadas sincronizaciones seguidas. Espera unos minutos.");

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (e: SyncProgress) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          open = false;
        }
      };
      try {
        await runShopifySync({ trigger: "manual", userId: guard.me.id, dryRun: parsed.data.dryRun, deadline: Date.now() + 270_000, onProgress: emit });
      } catch (e) {
        emit({ type: "error", message: e instanceof Error ? e.message : "Error inesperado." });
      } finally {
        if (open) controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
