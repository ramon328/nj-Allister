import type { ReactNode } from "react";
import { requireAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { AdminShell, type ShellCounts } from "@/features/admin/ui/admin-shell";
import { AdminAssistant } from "@/features/assistant/ui/assistant";
import { loadAdminNotifications } from "@/features/admin/notifications";

export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Conteos de la barra (badge "por preparar" y punto de avisos). Si falla, el panel igual carga. */
async function shellCounts(): Promise<ShellCounts> {
  try {
    const supabase = await createClient();
    const head = { count: "exact" as const, head: true };
    const [toFulfil, unpaid, alerts] = await Promise.all([
      supabase.from("orders").select("id", head).in("status", ["paid", "preparing"]),
      supabase.from("orders").select("id", head).eq("status", "pending"),
      supabase.from("order_events").select("id", head).eq("internal", true).like("note", "⚠%").gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString()),
    ]);
    return { toFulfil: toFulfil.count ?? 0, unpaid: unpaid.count ?? 0, alerts: alerts.count ?? 0 };
  } catch {
    return { toFulfil: 0, unpaid: 0, alerts: 0 };
  }
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const profile = await requireAdmin();
  const [counts, notifications] = await Promise.all([shellCounts(), loadAdminNotifications()]);
  return (
    <>
      <AdminShell role={profile.role} email={profile.email} counts={counts} notifications={notifications}>{children}</AdminShell>
      <AdminAssistant userId={profile.id} />
    </>
  );
}
