import Link from "next/link";
import { adminListCollections } from "@/features/catalog/queries";
import { Badge } from "@/components/ui";
import { EmptyState, IndexCard, PageHeader, btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";

export const metadata = { title: "Colecciones · Admin" };

export default async function CollectionsPage() {
  const collections = await adminListCollections();
  return (
    <>
      <PageHeader title="Colecciones" primary={<Link href="/admin/colecciones/nueva" className={btn.primary}><Icon name="plus" />Crear colección</Link>} />
      <IndexCard>
        {collections.length === 0 ? (
          <EmptyState title="Agrupa tus lentes en colecciones" action={<Link href="/admin/colecciones/nueva" className={btn.primary}>Crear colección</Link>}>Las colecciones ordenan el catálogo (Sol, Ópticos, Ofertas…) y aparecen en la portada y el menú.</EmptyState>
        ) : (
          <div className="atable-wrap"><table className="atable">
            <thead><tr><th><span className="sr-only">Imagen</span></th><th>Colección</th><th className="num">Productos</th><th>Estado</th><th className="num">Orden</th></tr></thead>
            <tbody>
              {collections.map((c) => (
                <tr key={c.id}>
                  <td className="atable__img">{c.image_url ? <img src={c.image_url} alt="" width={48} height={48} loading="lazy" /> : <span className="atable__ph" aria-hidden="true" />}</td>
                  <td><Link href={`/admin/colecciones/${c.id}`} className="link-underline"><strong>{c.name}</strong></Link><br /><small>/coleccion?c={c.slug}{c.badge ? ` · ${c.badge}` : ""}</small></td>
                  <td className="num">{c.product_count}</td>
                  <td>{c.active ? <Badge tone="ok">Visible</Badge> : <Badge>Oculta</Badge>}</td>
                  <td className="num">{c.sort}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </IndexCard>
    </>
  );
}
