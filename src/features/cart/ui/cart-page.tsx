"use client";
import Image from "next/image";
import { formatCLP, freeShippingLabel } from "@/lib/format";
import { ArrowIcon } from "@/components/ui";
import { cart, lineKey, lineLabel, useCart } from "../store";
import type { PromotionRule } from "@/features/promotions/compute";
import { FreeTag, PromoNudge, PromoTotalRow, useCartTotals } from "@/features/promotions/ui/cart-promo";
import { FreeShippingHint } from "./free-shipping";

export function CartPage({ freeShippingMin, shipping, promotions = [] }: { freeShippingMin: number; shipping: number; promotions?: PromotionRule[] }) {
  const state = useCart();
  const t = useCartTotals(state.items, promotions, { freeShippingMin, shipping });
  const subtotal = t.subtotal;
  const ship = t.shipping;
  if (state.items.length === 0) {
    return (
      <div className="empty">
        <p className="empty__title">Tu carro está vacío.</p>
        <p className="muted">Explora anteojos de sol, filtro azul y lectura magnéticos. {freeShippingLabel(freeShippingMin)}.</p>
        <a href="/coleccion" className="btn btn--dark"><span>Ver la colección</span><i className="btn__icon"><ArrowIcon /></i></a>
      </div>
    );
  }
  return (
    <div className="cartpage">
      <ul className="cartpage__list">
        {state.items.map((i, idx) => {
          const k = lineKey(i);
          return (
            <li key={k} className="line line--lg">
              <a href={`/lentes/${i.slug}`} className="line__img">{i.image ? <Image src={i.image} alt="" width={160} height={160} /> : null}</a>
              <div className="line__body">
                <a href={`/lentes/${i.slug}`} className="line__name">{i.name}</a>
                <p className="line__meta">{lineLabel(i) || i.sku}</p>
                {i.instructions ? <p className="line__note">Instrucciones: {i.instructions}</p> : null}
                <p className="line__unit">{formatCLP(i.price)} c/u {i.comparePrice ? <s>{formatCLP(i.comparePrice)}</s> : null}</p>
                <FreeTag free={t.freeUnits[idx] ?? 0} quantity={i.quantity} label={t.promotion?.label} />
                <div className="line__row">
                  <div className="qty" role="group" aria-label={`Cantidad de ${i.name}`}>
                    <button type="button" onClick={() => cart.setQty(k, i.quantity - 1)} aria-label="Quitar una unidad" disabled={i.quantity <= 1}>−</button>
                    <span aria-live="polite">{i.quantity}</span>
                    <button type="button" onClick={() => cart.setQty(k, i.quantity + 1)} aria-label="Agregar una unidad" disabled={i.quantity >= 20}>+</button>
                  </div>
                  <button type="button" className="line__remove" onClick={() => cart.remove(k)} aria-label={`Quitar ${i.name} del carro`}>Quitar</button>
                  <p className="line__price">{formatCLP(i.price * i.quantity)}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <aside className="cartpage__aside">
        <dl className="totals">
          <div><dt>Subtotal</dt><dd>{formatCLP(subtotal)}</dd></div>
          <PromoTotalRow totals={t} />
          <div><dt>Despacho</dt><dd>{ship > 0 ? formatCLP(ship) : "Gratis"}</dd></div>
          <div className="totals__total"><dt>Total <small>IVA incluido</small></dt><dd>{formatCLP(t.total)}</dd></div>
        </dl>
        <PromoNudge items={state.items} promotions={promotions} now={t.now} />
        {ship > 0 ? <FreeShippingHint missing={freeShippingMin - (subtotal - t.discount)} min={freeShippingMin} /> : null}
        <a href="/checkout" className="btn btn--dark btn--lg"><span>Ir a pagar</span><i className="btn__icon"><ArrowIcon /></i></a>
        <p className="muted">Pago seguro con Webpay o Mercado Pago: tarjetas de crédito y débito, o transferencia. Los códigos de descuento se aplican en el checkout.</p>
      </aside>
    </div>
  );
}
