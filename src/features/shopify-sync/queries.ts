import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SyncRunView } from "./types";

/** Últimas ejecuciones (RLS: solo admin). La más reciente con cambios o conflictos trae el detalle. */
export async function listSyncRuns(limit = 12): Promise<SyncRunView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("sync_runs").select("id, trigger, status, dry_run, started_at, finished_at, message, stats").eq("source", "shopify").order("started_at", { ascending: false }).limit(limit);
  if (error || !data) return [];
  const runs = data as unknown as SyncRunView[];
  // Último informe con contenido (las ejecuciones "sin cambios" del cron no esconden los conflictos pendientes).
  const { data: detail } = await supabase
    .from("sync_runs")
    .select("id, trigger, status, dry_run, started_at, finished_at, message, stats, changes, conflicts")
    .eq("source", "shopify")
    .or("stats->>actualizados.gt.0,stats->>creados.gt.0,stats->>conflictos.gt.0,stats->>ocultados.gt.0,stats->>colecciones_creadas.gt.0,stats->>colecciones_actualizadas.gt.0")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (detail) {
    const d = detail as unknown as SyncRunView;
    const i = runs.findIndex((r) => r.id === d.id);
    if (i >= 0) runs[i] = d;
    else runs.push(d);
  }
  return runs;
}
