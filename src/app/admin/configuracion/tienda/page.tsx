import { Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminLoadContent } from "@/features/cms/queries";
import { BrandPanel } from "@/features/cms/ui/panels";
import { PageHeader } from "@/features/admin/ui/page";

export const metadata = { title: "Detalles de la tienda · Admin" };

/** Configuración → Detalles de la tienda (como en Shopify): nombre, contacto, redes y políticas. */
export default async function StoreDetailsPage() {
  await requireAdmin();
  let content: Awaited<ReturnType<typeof adminLoadContent>> | null = null;
  try {
    content = await adminLoadContent("home");
  } catch (e) {
    console.error("[cms] detalles de la tienda", e instanceof Error ? e.message : e);
  }
  return (
    <div className="stack">
      <PageHeader title="Detalles de la tienda" icon="store" subtitle="Nombre, logo, contacto, redes sociales y políticas que se ven en la tienda." />
      {content ? <BrandPanel settings={content.settings} /> : <Banner tone="error">No se pudieron cargar los datos de la tienda. Recarga la página; si sigue, revisa la conexión con la base de datos.</Banner>}
    </div>
  );
}
