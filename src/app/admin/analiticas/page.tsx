import Link from "next/link";
import { getAnalytics, RANGES, type Range } from "@/features/analytics/queries";
import { SalesChart } from "@/features/analytics/ui/sales-chart";
import { BarList, CustomerMix, KpiTile } from "@/features/analytics/ui/blocks";
import { Card, PageHeader } from "@/features/admin/ui/page";
import { formatCLP } from "@/lib/format";
import s from "@/features/analytics/ui/analytics.module.css";

export const metadata = { title: "Informes y estadísticas · Admin" };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const range: Range = RANGES.find((r) => String(r) === sp.dias) ?? 30;
  const a = await getAnalytics(range);
  return (
    <div className={s.root}>
      <PageHeader
        title="Informes y estadísticas"
        subtitle="Ventas pagadas (pagado, preparando, enviado o entregado), en hora de Chile."
        secondary={
          <nav className={s.range} aria-label="Período">
            {RANGES.map((r) => <Link key={r} href={r === 30 ? "/admin/analiticas" : `/admin/analiticas?dias=${r}`} aria-current={r === range ? "page" : undefined}>{r} días</Link>)}
          </nav>
        }
      />
      <section className={s.kpis} aria-label="Indicadores">
        <KpiTile label="Ventas" kpi={a.sales} money />
        <KpiTile label="Pedidos" kpi={a.orders} />
        <KpiTile label="Ticket promedio" kpi={a.aov} money />
        <KpiTile label="Unidades vendidas" kpi={a.units} />
      </section>
      <Card title={`Ventas en el tiempo · ${formatCLP(a.sales.value)}`} id="ventas-tiempo">
        <SalesChart data={a.series} />
      </Card>
      <div className={s.grid2}>
        <Card title="Productos más vendidos" id="top-productos">
          <BarList empty="Sin ventas en el período." rows={a.topProducts.map((p) => ({ key: p.id, label: p.name, value: p.revenue, sub: `${p.units} u.`, href: `/admin/productos/${p.id}` }))} />
        </Card>
        <Card title="Ventas por colección" id="por-coleccion">
          <BarList empty="Sin ventas en el período." rows={a.byCollection.map((c) => ({ key: c.name, label: c.name, value: c.revenue, sub: `${c.units} u.` }))} />
        </Card>
        <Card title="Ventas por canal" id="por-canal">
          <BarList empty="Sin ventas en el período." rows={a.byChannel.map((c) => ({ key: c.name, label: c.name, value: c.revenue, sub: `${c.orders} ${c.orders === 1 ? "pedido" : "pedidos"}` }))} />
          <p className={s.note}>Según el primer origen de la visita (UTM o sitio de referencia). Los pedidos anteriores a la medición aparecen como “Sin datos de origen”.</p>
        </Card>
        <Card title="Clientes nuevos y recurrentes" id="clientes-mix">
          <CustomerMix data={a.customers} />
          <p className={s.note}>Recurrente = ya tenía un pedido pagado antes con el mismo correo.</p>
        </Card>
      </div>
      <p className={s.note}>La tasa de conversión no se muestra: la tienda no guarda visitas propias. Para eso usa los paneles de Meta, TikTok o Google Analytics conectados en Marketing.</p>
    </div>
  );
}
