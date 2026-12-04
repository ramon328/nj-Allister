import Link from "next/link";
import { Badge } from "@/components/ui";
import { filterCustomers, listCustomers, type CustomerFilter } from "@/features/customers/queries";
import { EmptyState, IndexCard, IndexTabs, IndexToolbar, PageHeader, Pagination, btn, filterCls } from "@/features/admin/ui/page";
import { formatCLP, formatDate } from "@/lib/format";

export const metadata = { title: "Clientes · Admin" };

type SP = Record<string, string | string[] | undefined>;
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const SEGMENTS: Array<[NonNullable<CustomerFilter["segment"]>, string]> = [["todos", "Todos"], ["compradores", "Compradores"], ["recurrentes", "Recurrentes"], ["cuentas", "Con cuenta"], ["sin-compra", "Sin compra"]];
const PAGE = 50;

/** Clientes derivados de pedidos + cuentas. Solo lectura para el equipo; no hay exportación a terceros. */
export default async function CustomersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const segment = SEGMENTS.find(([k]) => k === str(sp.segmento))?.[0] ?? "todos";
  const q = str(sp.q)?.trim().slice(0, 60) || undefined;
  const page = Math.max(1, Number(str(sp.p)) || 1);
  const all = await listCustomers();
  const rows = filterCustomers(all, { q, segment });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const slice = rows.slice((page - 1) * PAGE, page * PAGE);
  const buyers = all.filter((c) => c.paidOrders > 0).length;
  const returning = all.filter((c) => c.paidOrders > 1).length;
  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ segmento: segment === "todos" ? undefined : segment, q, ...patch })) if (v) u.set(k, v);
    const s = u.toString();
    return `/admin/clientes${s ? `?${s}` : ""}`;
  };
  return (
    <>
      <PageHeader title="Clientes" subtitle={`${all.length} ${all.length === 1 ? "cliente" : "clientes"} · ${buyers} con compras · ${buyers ? Math.round((returning / buyers) * 100) : 0}% vuelve a comprar`} />
      <IndexCard>
        <IndexTabs label="Segmentos de clientes" current={segment} tabs={SEGMENTS.map(([k, l]) => ({ key: k, label: l, href: k === "todos" ? "/admin/clientes" : `/admin/clientes?segmento=${k}`, count: filterCustomers(all, { segment: k }).length }))} />
        <IndexToolbar>
          <form action="/admin/clientes" role="search" className={filterCls.form}>
            {segment !== "todos" ? <input type="hidden" name="segmento" value={segment} /> : null}
            <input type="search" name="q" defaultValue={q ?? ""} placeholder="Buscar por nombre, correo o teléfono" aria-label="Buscar clientes" className={`input input--sm ${filterCls.search}`} />
            <button type="submit" className={btn.secondary}>Buscar</button>
            {q ? <Link href={href({ q: undefined })} className={btn.plain}>Limpiar</Link> : null}
          </form>
        </IndexToolbar>
        {slice.length === 0 ? (
          q || segment !== "todos" ? <EmptyState compact title="No hay clientes con estos filtros." action={<Link href="/admin/clientes" className={btn.secondary}>Ver todos</Link>} /> : <EmptyState title="Aún no hay clientes">Cada persona que compra o crea su cuenta aparece aquí, con sus pedidos y lo que ha gastado.</EmptyState>
        ) : (
          <div className="atable-wrap"><table className="atable">
            <thead><tr><th>Cliente</th><th>Cuenta</th><th className="num">Pedidos</th><th className="num">Total gastado</th><th>Último pedido</th></tr></thead>
            <tbody>
              {slice.map((c) => (
                <tr key={c.key}>
                  <td><Link href={`/admin/clientes/${c.key}`} className="link-underline"><strong>{c.name || c.email}</strong></Link><br /><small>{c.email}{c.phone ? ` · ${c.phone}` : ""}</small></td>
                  <td>{c.hasAccount ? <Badge tone="info">Con cuenta</Badge> : <Badge>Invitado</Badge>}</td>
                  <td className="num">{c.paidOrders} {c.paidOrders === 1 ? "pedido" : "pedidos"}{c.orders > c.paidOrders ? <small> · {c.orders - c.paidOrders} sin pagar</small> : null}</td>
                  <td className="num">{formatCLP(c.spent)}</td>
                  <td className="nowrap">{c.lastOrderAt ? formatDate(c.lastOrderAt) : <small>Sin pedidos</small>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <Pagination page={page} pages={pages} total={rows.length} noun={["cliente", "clientes"]} href={(p) => href({ p: p > 1 ? String(p) : undefined })} />
      </IndexCard>
    </>
  );
}
