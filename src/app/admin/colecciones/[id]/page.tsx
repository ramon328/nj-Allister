import { notFound } from "next/navigation";
import { z } from "zod";
import { adminListCollections } from "@/features/catalog/queries";
import { CollectionForm } from "@/features/admin/ui/forms";
import { Badge } from "@/components/ui";
import { PageHeader, btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";

export const metadata = { title: "Colección · Admin" };

/** Detalle de colección (o /nueva para crear una) con barra "Cambios sin guardar". */
export default async function CollectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === "nueva") {
    return (
      <>
        <PageHeader title="Crear colección" back={{ href: "/admin/colecciones", label: "Colecciones" }} />
        <CollectionForm />
      </>
    );
  }
  if (!z.string().uuid().safeParse(id).success) notFound();
  const c = (await adminListCollections()).find((x) => x.id === id);
  if (!c) notFound();
  return (
    <>
      <PageHeader
        title={c.name}
        back={{ href: "/admin/colecciones", label: "Colecciones" }}
        meta={c.active ? <Badge tone="ok">Visible</Badge> : <Badge>Oculta</Badge>}
        subtitle={`${c.product_count} ${c.product_count === 1 ? "producto" : "productos"}`}
        secondary={<a href={`/coleccion?c=${c.slug}`} target="_blank" rel="noopener" className={btn.secondary}><Icon name="external" />Ver en la tienda</a>}
        more={[{ label: "Ver sus productos", href: `/admin/productos?c=${c.id}&inactivos=1`, icon: "products" }]}
      />
      <CollectionForm c={c} />
    </>
  );
}
