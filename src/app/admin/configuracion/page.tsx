import { getSettings } from "@/features/catalog/queries";
import { SettingsForm } from "@/features/admin/ui/forms";
import { PageHeader } from "@/features/admin/ui/page";

export const metadata = { title: "Configuración · Admin" };

export default async function SettingsPage() {
  const s = await getSettings();
  return (
    <>
      <PageHeader
        title="Configuración"
        subtitle="Despacho, envío gratis, WhatsApp y barra de anuncios de la tienda."
        more={[
          { label: "Preferencias: marca, contacto y SEO", href: "/admin/contenido?tab=marca", icon: "store" },
          { label: "Correo de la tienda", href: "/admin/correo", icon: "mail" },
          { label: "Pagos con Flow", href: "/admin/pagos", icon: "card" },
        ]}
      />
      <SettingsForm s={s} />
    </>
  );
}
