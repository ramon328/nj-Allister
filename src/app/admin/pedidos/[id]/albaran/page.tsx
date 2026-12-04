import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getOrderAdmin } from "@/features/orders/queries";
import { formatDate } from "@/lib/format";
import { PrintButton } from "@/features/orders/ui/print-button";
import { btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";
import s from "@/features/orders/ui/packing-slip.module.css";

export const metadata = { title: "Guía de despacho · Admin" };

/** Guía de despacho (packing slip) imprimible: qué va en la caja y a dónde, sin precios. */
export default async function PackingSlipPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const detail = await getOrderAdmin(id);
  if (!detail) notFound();
  const { order: o, items } = detail;
  const a = o.address;
  return (
    <>
      <div className={s.bar}>
        <Link href={`/admin/pedidos/${o.id}`} className={btn.plain}><Icon name="arrow-left" />Volver al pedido</Link>
        <PrintButton />
      </div>
      <article className={s.slip} aria-label={`Guía de despacho del pedido #${o.number}`}>
        <header className={s.top}>
          <img src="/assets/web/logo.png" alt="Allister Eyewear" width={115} height={44} />
          <p className={s.num}><span className={s.label}>Pedido</span><strong>#{o.number}</strong>{formatDate(o.created_at)}</p>
        </header>
        <div className={s.cols}>
          <div><p className={s.label}>Enviar a</p><address>{o.guest_name}<br />{a.street} {a.number}{a.apartment ? `, ${a.apartment}` : ""}<br />{a.comuna}, {a.city}<br />{a.region}{a.postal_code ? ` · ${a.postal_code}` : ""}<br />{o.guest_phone}</address></div>
          <div><p className={s.label}>Contacto</p><p>{o.guest_email}</p>{o.tracking ? <><p className={`${s.label} ${s.gap}`}>Seguimiento</p><p>{o.tracking}</p></> : null}</div>
        </div>
        <table className={s.table}>
          <thead><tr><th>Artículo</th><th className={s.qty}>Cantidad</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td>{i.name}<small>{[i.sku, i.variant_label, ...(i.options ?? []).map((op) => `${op.name}: ${op.value}`)].filter(Boolean).join(" · ")}</small>{i.instructions ? <small>Instrucciones: {i.instructions}</small> : null}</td>
                <td className={s.qty}>{i.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {o.notes ? <div className={s.notes}><p className={s.label}>Indicaciones del cliente</p><p>{o.notes}</p></div> : null}
        <p className={s.thanks}>Gracias por comprar en Allister Eyewear.</p>
      </article>
    </>
  );
}
