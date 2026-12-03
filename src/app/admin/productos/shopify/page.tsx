import { PageHeader } from "@/features/admin/ui/page";
import { listSyncRuns } from "@/features/shopify-sync/queries";
import { SyncPanel } from "@/features/shopify-sync/ui/sync-panel";

export const metadata = { title: "Sincronizar con Shopify · Admin" };
// La sincronización manual corre en /api/admin/shopify-sync (hasta 5 minutos).
export const dynamic = "force-dynamic";

/** Sincronización Shopify → Allister: botón manual con progreso, último informe (cambios y conflictos) e historial. */
export default async function ShopifySyncPage() {
  const runs = await listSyncRuns();
  return (
    <>
      <PageHeader title="Sincronizar con Shopify" back={{ href: "/admin/productos", label: "Productos" }} subtitle="La tienda original (allister-eyewear.com) sigue siendo donde se editan las fichas: aquí se traen sus cambios." />
      <SyncPanel runs={runs} />
    </>
  );
}
