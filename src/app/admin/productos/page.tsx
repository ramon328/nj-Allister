import Link from "next/link";
import { ADMIN_PAGE_SIZE, adminListCollections, adminProductsPage, listOptionPresets, type AdminSort } from "@/features/catalog/queries";
import { AdminProducts } from "@/features/catalog/ui/admin-products";
import { PresetsPanel } from "@/features/catalog/ui/presets-panel";
import { IndexCard, IndexTabs, IndexToolbar, PageHeader, Pagination, btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";

type SP = Record<string, string | string[] | undefined>;
const SORTS: Array<[AdminSort, string]> = [["recientes", "Recientes"], ["precio-asc", "Precio: menor"], ["precio-desc", "Precio: mayor"], ["stock-asc", "Stock: menor"], ["stock-desc", "Stock: mayor"], ["nombre", "Nombre"]];

export default async function ProductsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const q = str("q")?.slice(0, 60);
  const kind = str("tipo") || undefined;
  const inactive = sp.inactivos === "1";
  const collection = str("c") || undefined;
  const sort = (SORTS.find(([v]) => v === str("orden"))?.[0] ?? "recientes") as AdminSort;
  const page = Math.max(1, Number(str("p")) || 1);
  const [{ items, total }, collections, presets] = await Promise.all([adminProductsPage({ q, kind, inactive, collection, sort, page }), adminListCollections(), listOptionPresets()]);
  const pages = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    const cur: Record<string, string | undefined> = { tipo: kind, inactivos: inactive ? "1" : undefined, c: collection, orden: sort === "recientes" ? undefined : sort, q, ...patch };
    for (const [k, v] of Object.entries(cur)) if (v) u.set(k, v);
    const s = u.toString();
    return `/admin/productos${s ? `?${s}` : ""}`;
  };
  return (
    <div className="stack">
      <PageHeader
        title="Productos"
        secondary={<Link href="/admin/productos/importar" className={btn.secondary}>Importar productos</Link>}
        more={[{ label: "Sincronizar con Shopify", href: "/admin/productos/shopify", icon: "spark" }, { label: "Inventario", href: "/admin/productos/inventario", icon: "box" }, { label: "Colecciones", href: "/admin/colecciones", icon: "products" }]}
        primary={<Link href="/admin/productos/nuevo" className={btn.primary}><Icon name="plus" />Nuevo producto</Link>}
      />
      {/* Como Shopify: pestañas, búsqueda y tabla en una sola tarjeta. */}
      <IndexCard>
        <IndexTabs
          label="Tipo"
          current={kind ?? ""}
          tabs={[["", "Todos"], ["sol", "Sol"], ["optico", "Ópticos"], ["lectura", "Lectura"]].map(([v, l]) => ({ key: v, label: l, href: href({ tipo: v || undefined, p: undefined }) }))}
        />
        <IndexToolbar>
          <form action="/admin/productos" className="filters__search aprods__filters">
            {kind ? <input type="hidden" name="tipo" value={kind} /> : null}
            {inactive ? <input type="hidden" name="inactivos" value="1" /> : null}
            <input type="search" name="q" defaultValue={q ?? ""} placeholder="Buscar por nombre o SKU" aria-label="Buscar por nombre o SKU" className="input input--sm" />
            <select name="c" defaultValue={collection ?? ""} aria-label="Colección" className="input input--sm input--select"><option value="">Todas las colecciones</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <select name="orden" defaultValue={sort} aria-label="Ordenar" className="input input--sm input--select">{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <button type="submit" className={btn.secondary}>Filtrar</button>
          </form>
          <a href={href({ inactivos: inactive ? undefined : "1", p: undefined })} className={`chip chip--sm ${inactive ? "is-on" : ""}`} aria-pressed={inactive}>Incluir borradores</a>
        </IndexToolbar>
        <AdminProducts items={items} collections={collections} presets={presets} emptyText={q || kind || collection ? "No hay productos con estos filtros." : "Aún no hay productos."} />
        <Pagination page={page} pages={pages} total={total} noun={["producto", "productos"]} href={(n) => href({ p: n > 1 ? String(n) : undefined })} />
      </IndexCard>
      <PresetsPanel presets={presets} collections={collections} />
    </div>
  );
}
