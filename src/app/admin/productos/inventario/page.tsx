import Link from "next/link";
import Image from "next/image";
import { ADMIN_PAGE_SIZE, adminInventoryPage, type InventoryView } from "@/features/catalog/queries";
import { StockInline } from "@/features/admin/ui/forms";
import { Badge } from "@/components/ui";
import { EmptyState, IndexCard, IndexTabs, IndexToolbar, PageHeader, Pagination, btn, filterCls } from "@/features/admin/ui/page";

export const metadata = { title: "Inventario · Admin" };

type SP = Record<string, string | string[] | undefined>;
const VIEWS: Array<[InventoryView, string]> = [["todos", "Todos"], ["bajo", "Stock bajo"], ["agotados", "Agotados"]];

/** Inventario: stock de todos los productos (incluidos ocultos), del más escaso al más abundante. */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const view = VIEWS.find(([k]) => k === sp.vista)?.[0] ?? "todos";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) || undefined : undefined;
  const page = Math.max(1, Number(sp.p) || 1);
  const { rows, total, counts } = await adminInventoryPage({ view, q, page });
  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ vista: view === "todos" ? undefined : view, q, ...patch })) if (v) u.set(k, v);
    const str = u.toString();
    return `/admin/productos/inventario${str ? `?${str}` : ""}`;
  };
  return (
    <>
      <PageHeader title="Inventario" back={{ href: "/admin/productos", label: "Productos" }} subtitle="Edita el stock directo en la tabla. Se descuenta solo con cada venta." />
      <IndexCard>
        <IndexTabs label="Vistas de inventario" current={view} tabs={VIEWS.map(([k, l]) => ({ key: k, label: l, href: k === "todos" ? "/admin/productos/inventario" : `/admin/productos/inventario?vista=${k}`, count: counts[k] }))} />
        <IndexToolbar>
          <form action="/admin/productos/inventario" role="search" className={filterCls.form}>
            {view !== "todos" ? <input type="hidden" name="vista" value={view} /> : null}
            <input type="search" name="q" defaultValue={q ?? ""} placeholder="Nombre o SKU" aria-label="Buscar en inventario" className={`input input--sm ${filterCls.search}`} />
            <button type="submit" className={btn.secondary}>Buscar</button>
          </form>
        </IndexToolbar>
        {rows.length === 0 ? (
          <EmptyState compact title={view === "agotados" ? "Nada agotado" : "Sin productos en esta vista"}>{view === "todos" ? "Prueba con otro nombre o SKU." : "Bien: no hay productos con poco stock."}</EmptyState>
        ) : (
          <div className="atable-wrap"><table className="atable">
            <thead><tr><th><span className="sr-only">Foto</span></th><th>Producto</th><th>SKU</th><th>Estado</th><th className="num">Disponible</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className={p.stock <= 2 ? "is-low" : ""}>
                  <td className="atable__img">{p.image_url ? <Image src={p.image_url} alt="" width={48} height={48} /> : <span className="atable__ph" aria-hidden="true" />}</td>
                  <td><Link href={`/admin/productos/${p.id}`} className="link-underline">{p.name}</Link>{p.color_label ? <><br /><small>{p.color_label}</small></> : null}</td>
                  <td className="nowrap">{p.sku}</td>
                  <td>{p.active ? <span className="tag tag--ok tag--live">Activo</span> : <Badge tone="info">Borrador</Badge>}</td>
                  <td className="num"><StockInline id={p.id} stock={p.stock} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <Pagination page={page} pages={Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE))} total={total} noun={["producto", "productos"]} href={(p) => href({ p: p > 1 ? String(p) : undefined })} />
      </IndexCard>
    </>
  );
}
