import Link from "next/link";
import { ORDER_VIEWS, adminOrdersPage, countOrdersByStatus, ORDERS_PAGE_SIZE, type OrderViewKey } from "@/features/orders/queries";
import { ORDER_STATUSES, ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { AdminOrdersTable } from "@/features/orders/ui/admin-orders-table";
import { EmptyState, IndexCard, IndexTabs, IndexToolbar, PageHeader, Pagination, btn, filterCls } from "@/features/admin/ui/page";
import type { OrderStatus } from "@/lib/supabase/database.types";

export const metadata = { title: "Pedidos · Admin" };

type SP = Record<string, string | string[] | undefined>;
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function OrdersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const view: OrderViewKey = (Object.keys(ORDER_VIEWS) as OrderViewKey[]).find((k) => k === str(sp.vista)) ?? "todos";
  // ?estado= (filtro fino) sigue funcionando y manda sobre la pestaña.
  const estado = str(sp.estado);
  const status = estado && ORDER_STATUSES.includes(estado as OrderStatus) ? (estado as OrderStatus) : undefined;
  const q = str(sp.q)?.trim().slice(0, 60) || undefined;
  const page = Math.max(1, Math.min(1000, Number(str(sp.p)) || 1));

  const statuses = status ? [status] : ORDER_VIEWS[view].statuses;
  const [{ rows, total }, counts] = await Promise.all([adminOrdersPage({ statuses, q, page }), countOrdersByStatus()]);
  const all = Object.values(counts).reduce((a, n) => a + n, 0);
  const viewCount = (k: OrderViewKey) => { const st = ORDER_VIEWS[k].statuses; return st ? st.reduce((a, s) => a + counts[s], 0) : all; };

  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    const cur: Record<string, string | undefined> = { vista: view === "todos" ? undefined : view, estado: status, q, ...patch };
    for (const [k, v] of Object.entries(cur)) if (v) u.set(k, v);
    const s = u.toString();
    return `/admin/pedidos${s ? `?${s}` : ""}`;
  };
  const pages = Math.max(1, Math.ceil(total / ORDERS_PAGE_SIZE));
  const filtered = Boolean(status || q);

  return (
    <>
      <PageHeader
        title="Pedidos"
        more={[{ label: "Pagos y conciliación", href: "/admin/pagos", icon: "card" }, { label: "Clientes", href: "/admin/clientes", icon: "customers" }]}
        primary={<Link href="/admin/pedidos?vista=sin-preparar" className={btn.primary}>Preparar pedidos{counts.paid + counts.preparing ? ` (${counts.paid + counts.preparing})` : ""}</Link>}
      />
      <IndexCard>
        <IndexTabs
          label="Vistas de pedidos"
          current={status ? "" : view}
          tabs={(Object.keys(ORDER_VIEWS) as OrderViewKey[]).map((k) => ({ key: k, label: ORDER_VIEWS[k].label, href: k === "todos" ? "/admin/pedidos" : `/admin/pedidos?vista=${k}`, count: viewCount(k) }))}
        />
        <IndexToolbar>
          <form action="/admin/pedidos" role="search" className={filterCls.form}>
            {view !== "todos" ? <input type="hidden" name="vista" value={view} /> : null}
            <input type="search" name="q" defaultValue={q ?? ""} placeholder="Buscar por N°, correo, nombre o teléfono" aria-label="Buscar pedidos por número, correo o nombre" className={`input input--sm ${filterCls.search}`} />
            <select name="estado" defaultValue={status ?? ""} aria-label="Filtrar por estado" className={`input input--sm input--select ${filterCls.select}`}>
              <option value="">Estado: todos</option>
              {ORDER_STATUSES.map((s) => <option key={s} value={s}>{ORDER_STATUS_LABEL[s].label}</option>)}
            </select>
            <button type="submit" className={btn.secondary}>Filtrar</button>
            {filtered ? <Link href={view === "todos" ? "/admin/pedidos" : `/admin/pedidos?vista=${view}`} className={btn.plain}>Limpiar</Link> : null}
          </form>
        </IndexToolbar>
        <AdminOrdersTable
          orders={rows}
          emptyNode={
            filtered ? (
              <EmptyState title="No hay pedidos con estos filtros." compact action={<Link href="/admin/pedidos" className={btn.secondary}>Ver todos los pedidos</Link>}>Prueba con otro número, correo o estado.</EmptyState>
            ) : view === "sin-preparar" ? (
              <EmptyState title="Todo despachado" compact>No hay pedidos pagados esperando preparación. Cuando entre una venta aparecerá aquí.</EmptyState>
            ) : view === "sin-pagar" ? (
              <EmptyState title="No hay pedidos esperando pago" compact>Cuando alguien haga un pedido y no lo pague aún, aparecerá aquí. Se cancelan solos a las 48 h.</EmptyState>
            ) : view === "enviados" ? (
              <EmptyState title="No hay pedidos en camino" compact>Los pedidos que marques como enviados aparecerán aquí hasta que se entreguen.</EmptyState>
            ) : (
              <EmptyState title="Aún no hay pedidos en esta vista" action={<a href="/" target="_blank" rel="noopener" className={btn.secondary}>Ver tienda</a>}>Los pedidos aparecen aquí apenas un cliente compra en la tienda.</EmptyState>
            )
          }
        />
        <Pagination page={page} pages={pages} total={total} noun={["pedido", "pedidos"]} href={(p) => href({ p: p > 1 ? String(p) : undefined })} />
      </IndexCard>
    </>
  );
}
