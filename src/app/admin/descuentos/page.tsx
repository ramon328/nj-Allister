import { createClient } from "@/lib/supabase/server";
import { PromoForm } from "@/features/admin/ui/forms";
import { adminListCollections } from "@/features/catalog/queries";
import { adminListPromotions } from "@/features/promotions/queries";
import { AdminPromotions } from "@/features/promotions/ui/admin-promotions";
import { PageHeader, btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";

export const metadata = { title: "Descuentos · Admin" };

export default async function PromosPage() {
  const supabase = await createClient();
  const [{ data }, promotions, collections] = await Promise.all([
    supabase.from("promo_codes").select("*").order("created_at", { ascending: false }),
    adminListPromotions(),
    adminListCollections(),
  ]);
  return (
    <div className="stack">
      <PageHeader
        title="Descuentos"
        subtitle="Promociones automáticas (2x1, % por colección) y códigos que el cliente escribe en el carro."
        secondary={<a href="#nuevo-codigo" className={btn.secondary}>Crear código</a>}
        primary={<a href="#nueva-promocion" className={btn.primary}><Icon name="plus" />Crear promoción</a>}
      />
      <AdminPromotions promotions={promotions} collections={collections.map((c) => ({ id: c.id, name: c.name }))} />
      <h2 className="h3">Códigos de descuento</h2>
      <PromoForm codes={data ?? []} />
    </div>
  );
}
