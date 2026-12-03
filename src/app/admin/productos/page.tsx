import Link from "next/link";
import { ADMIN_PAGE_SIZE, adminListCollections, adminProductsPage, listOptionPresets, type AdminSort } from "@/features/catalog/queries";
import { AdminProducts } from "@/features/catalog/ui/admin-products";
import { PresetsPanel } from "@/features/catalog/ui/presets-panel";
import { PageHeader, btn } from "@/features/admin/ui/page";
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
      <div className="filters__tools">
        <nav className="chips" aria-label="Tipo">
          {[["", "Todos"], ["sol", "Sol"], ["optico", "Ópticos"], ["lectura", "Lectura"]].map(([v, l]) => <a key={v} href={href({ tipo: v || undefined, p: undefined })} className={`chip chip--sm ${(kind ?? "") === v ? "is-on" : ""}`}>{l}</a>)}
          <a href={href({ inactivos: inactive ? undefined : "1", p: undefined })} className={`chip chip--sm ${inactive ? "is-on" : ""}`}>Incluir ocultos</a>
        </nav>
        <form action="/admin/productos" className="filters__search aprods__filters">
          {kind ? <input type="hidden" name="tipo" value={kind} /> : null}
          {inactive ? <input type="hidden" name="inactivos" value="1" /> : null}
          <input type="search" name="q" defaultValue={q ?? ""} placeholder="Nombre o SKU" aria-label="Buscar por nombre o SKU" className="input input--sm" />
          <select name="c" defaultValue={collection ?? ""} aria-label="Colección" className="input input--sm input--select"><option value="">Colecciones</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select name="orden" defaultValue={sort} aria-label="Ordenar" className="input input--sm input--select">{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <button type="submit" className="chip chip--sm">Aplicar</button>
        </form>
        <span className="filters__count">{total} {total === 1 ? "producto" : "productos"}</span>
      </div>
      <PresetsPanel presets={presets} collections={collections} />
      <AdminProducts items={items} collections={collections} presets={presets} emptyText={q || kind || collection ? "No hay productos con estos filtros." : "Aún no hay productos."} />
      {pages > 1 ? (
        <nav className="apager" aria-label="Páginas">
          {page > 1 ? <a href={href({ p: String(page - 1) })} className="chip chip--sm">← Anterior</a> : <span />}
          <span className="apager__n">Página {page} de {pages}</span>
          {page < pages ? <a href={href({ p: String(page + 1) })} className="chip chip--sm">Siguiente →</a> : <span />}
        </nav>
      ) : null}
    </div>
  );
}
