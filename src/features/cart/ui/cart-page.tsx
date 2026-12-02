"use client";
import Image from "next/image";
import { formatCLP } from "@/lib/format";
import { ArrowIcon } from "@/components/ui";
import { cart, cartSubtotal, lineKey, lineLabel, useCart } from "../store";
import { FreeShippingHint } from "./free-shipping";

export function CartPage({ freeShippingMin, shipping }: { freeShippingMin: number; shipping: number }) {
  const state = useCart();
  const subtotal = cartSubtotal(state);
  const ship = subtotal >= freeShippingMin ? 0 : shipping;
  if (state.items.length === 0) {
    return (
      <div className="empty">
        <p className="empty__title">Tu carro está vacío.</p>
        <p className="muted">Explora anteojos de sol, filtro azul y lectura magnéticos. Envío gratis desde {formatCLP(freeShippingMin)}.</p>
        <a href="/coleccion" className="btn btn--dark"><span>Ver la colección</span><i className="btn__icon"><ArrowIcon /></i></a>
      </div>
    );
  }
  return (
    <div className="cartpage">
      <ul className="cartpage__list">
        {state.items.map((i) => {
          const k = lineKey(i);
          return (
            <li key={k} className="line line--lg">
              <a href={`/lentes/${i.slug}`} className="line__img">{i.image ? <Image src={i.image} alt="" width={160} height={160} /> : null}</a>
              <div className="line__body">
                <a href={`/lentes/${i.slug}`} className="line__name">{i.name}</a>
                <p className="line__meta">{lineLabel(i) || i.sku}</p>
                {i.instructions ? <p className="line__note">Instrucciones: {i.instructions}</p> : null}
                <p className="line__unit">{formatCLP(i.price)} c/u {i.comparePrice ? <s>{formatCLP(i.comparePrice)}</s> : null}</p>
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
          <div><dt>Despacho</dt><dd>{ship > 0 ? formatCLP(ship) : "Gratis"}</dd></div>
          <div className="totals__total"><dt>Total <small>IVA incluido</small></dt><dd>{formatCLP(subtotal + ship)}</dd></div>
        </dl>
        {ship > 0 ? <FreeShippingHint missing={freeShippingMin - subtotal} min={freeShippingMin} /> : null}
        <a href="/checkout" className="btn btn--dark btn--lg"><span>Ir a pagar</span><i className="btn__icon"><ArrowIcon /></i></a>
        <p className="muted">Pago seguro con Flow: Webpay, tarjetas de crédito y débito, o transferencia. Los códigos de descuento se aplican en el checkout.</p>
      </aside>
    </div>
  );
}
