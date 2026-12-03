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
      />
      <SettingsForm s={s} />
    </>
  );
}
