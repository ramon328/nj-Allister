import Link from "next/link";
import { listOrders } from "@/features/orders/queries";
import { ORDER_STATUSES, ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { formatCLP, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui";
import type { OrderStatus } from "@/lib/supabase/database.types";

type SP = Record<string, string | string[] | undefined>;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const status = typeof sp.estado === "string" && ORDER_STATUSES.includes(sp.estado as OrderStatus) ? (sp.estado as OrderStatus) : undefined;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 60) : undefined;
  const orders = await listOrders(status, q);
  return (
    <div className="stack">
      <h1 className="h2">Pedidos</h1>
      <div className="filters__tools">
        <nav className="chips" aria-label="Estado">
          <Link href="/admin/pedidos" className={`chip chip--sm ${!status ? "is-on" : ""}`}>Todos</Link>
          {ORDER_STATUSES.map((s) => <a key={s} href={`/admin/pedidos?estado=${s}`} className={`chip chip--sm ${status === s ? "is-on" : ""}`}>{ORDER_STATUS_LABEL[s].label}</a>)}
        </nav>
        <form action="/admin/pedidos" className="filters__search">{status ? <input type="hidden" name="estado" value={status} /> : null}<input type="search" name="q" defaultValue={q ?? ""} placeholder="N°, correo o nombre" aria-label="Buscar pedidos por número, correo o nombre" className="input input--sm" /></form>
      </div>
      <div className="atable-wrap"><table className="atable">
        <thead><tr><th>#</th><th>Fecha</th><th>Cliente</th><th>Comuna</th><th className="num">Unid.</th><th className="num">Total</th><th>Pago</th><th>Estado</th></tr></thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td><a href={`/admin/pedidos/${o.id}`} className="link-underline">#{o.number}</a></td>
              <td className="nowrap">{formatDateTime(o.created_at)}</td>
              <td>{o.guest_name}<br /><small>{o.guest_email}</small></td>
              <td>{o.address?.comuna}</td>
              <td className="num">{o.units}</td>
              <td className="num">{formatCLP(o.total_clp)}</td>
              <td className="nowrap">{o.paid_at ? <>Pagado{o.payment_method ? <><br /><small>{o.payment_method === "flow" ? "Flow" : "Mercado Pago"}</small></> : null}</> : o.payment_state === "processing" ? "En revisión" : o.payment_url ? "Link creado" : "—"}</td>
              <td><Badge tone={ORDER_STATUS_LABEL[o.status].tone}>{ORDER_STATUS_LABEL[o.status].label}</Badge></td>
            </tr>
          ))}
          {orders.length === 0 ? <tr><td colSpan={8} className="atable__empty">{status || q ? "No hay pedidos con estos filtros." : "Aún no hay pedidos."}</td></tr> : null}
        </tbody>
      </table></div>
    </div>
  );
}
