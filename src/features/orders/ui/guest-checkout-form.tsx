"use client";
import { useActionState, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { ArrowIcon, Banner, Btn, Field, Input, Textarea, useFocusFirstError } from "@/components/ui";
import { formatCLP } from "@/lib/format";
import { cart, cartSubtotal, lineKey, lineLabel, useCart } from "@/features/cart/store";
import type { PromotionRule } from "@/features/promotions/compute";
import { FreeTag, PromoNudge, PromoTotalRow, useCartTotals } from "@/features/promotions/ui/cart-promo";
import { checkPromo, placeGuestOrder, type GuestCheckoutState } from "../actions";
import { FreeShippingHint } from "@/features/cart/ui/free-shipping";
import { ComunaPostal } from "./comuna-postal";

/** Compra sin registro: contacto + dirección + descuento en un solo paso. */
export function GuestCheckoutForm({ freeShippingMin, shipping, defaultEmail, promotions = [] }: { freeShippingMin: number; shipping: number; defaultEmail?: string; promotions?: PromotionRule[] }) {
  const state = useCart();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  // Id de idempotencia: se crea en el primer envío y se reutiliza en los reintentos (refs solo fuera del render).
  const requestId = useRef<string | null>(null);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [promo, setPromo] = useState("");
  const [pct, setPct] = useState(0);
  const [promoMsg, setPromoMsg] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, action, pending] = useActionState(
    async (prev: GuestCheckoutState, fd: FormData) => {
      requestId.current ??= crypto.randomUUID();
      fd.set("request_id", requestId.current);
      setSaved(Object.fromEntries([...fd.entries()].filter((e): e is [string, string] => typeof e[1] === "string")));
      const r = await placeGuestOrder(prev, fd);
      if (r.status === "success" && r.orderId && r.token) {
        cart.clear();
        router.push(`/pedido/${r.orderId}?k=${r.token}&nuevo=1`);
      }
      return r;
    },
    { status: "idle" } as GuestCheckoutState,
  );
  // Adelanto: mismo cálculo que create_guest_order (promoción automática + código). Cobra el servidor.
  const t = useCartTotals(state.items, promotions, { freeShippingMin, shipping, codePct: pct });
  const subtotal = t.subtotal;
  const discount = t.discount;
  const ship = t.shipping;
  const total = t.total;
  const promoNote = pct > 0 ? codeVsPromoMessage(t) : null;
  const fe = result.fieldErrors ?? {};
  const itemsJson = JSON.stringify(state.items.map((i) => ({ product_id: i.productId, variant: i.variant ?? null, options: i.options ?? [], instructions: i.instructions ?? null, quantity: i.quantity, unit_price_clp: i.price })));

  useFocusFirstError(formRef, result);

  async function applyPromo() {
    if (!promo.trim()) {
      setPromoMsg("Escribe un código para aplicarlo.");
      return;
    }
    setChecking(true);
    const p = await checkPromo(promo, cartSubtotal(state));
    setChecking(false);
    setPct(p);
    setPromoMsg(p > 0 ? `Listo: ${p}% de descuento aplicado.` : "Ese código no es válido o ya venció. Revisa que esté bien escrito.");
  }

  if (state.items.length === 0) {
    return (
      <div className="empty">
        <p className="empty__title">Tu carro está vacío.</p>
        <p className="muted">Agrega unos anteojos para continuar con la compra.</p>
        <a href="/coleccion" className="btn btn--dark"><span>Ver la colección</span><i className="btn__icon"><ArrowIcon /></i></a>
      </div>
    );
  }

  return (
    <form ref={formRef} action={action} className="checkout" noValidate>
      <input type="hidden" name="items" value={itemsJson} />
      <input type="hidden" name="promo_code" value={pct > 0 ? promo.trim().toUpperCase() : ""} />
      <div className="checkout__main">
        <section className="checkout__block">
          <h2 className="h3"><em>01</em> Tus datos</h2>
          <div className="grid-2">
            <Field label="Nombre y apellido" name="name" error={fe.name}><Input name="name" defaultValue={saved.name ?? ""} autoComplete="name" required error={fe.name} /></Field>
            <Field label="Teléfono" name="phone" hint="Para coordinar la entrega." error={fe.phone}><Input name="phone" defaultValue={saved.phone ?? ""} type="tel" inputMode="tel" autoComplete="tel" placeholder="+56 9 1234 5678" required error={fe.phone} /></Field>
          </div>
          <Field label="Correo" name="email" hint="Ahí te mandamos el enlace para pagar y seguir el pedido." error={fe.email}>
            <Input name="email" type="email" inputMode="email" autoComplete="email" defaultValue={saved.email ?? defaultEmail ?? ""} placeholder="tu@correo.cl" required error={fe.email} />
          </Field>
        </section>

        <section className="checkout__block">
          <h2 className="h3"><em>02</em> Dirección de entrega</h2>
          <div className="grid-2 grid-2--street">
            <Field label="Calle" name="street" error={fe.street}><Input name="street" defaultValue={saved.street ?? ""} autoComplete="address-line1" required error={fe.street} /></Field>
            <Field label="Número" name="number" error={fe.number}><Input name="number" defaultValue={saved.number ?? ""} required error={fe.number} /></Field>
          </div>
          <Field label="Depto / casa / oficina" name="apartment" hint="Opcional." error={fe.apartment}><Input name="apartment" defaultValue={saved.apartment ?? ""} autoComplete="address-line2" error={fe.apartment} /></Field>
          <ComunaPostal defaults={saved} errors={{ comuna: fe.comuna, city: fe.city, region: fe.region, postal_code: fe.postal_code }} />
          <Field label="Indicaciones para la entrega" name="notes" hint="Opcional, máximo 300 caracteres." error={fe.notes}><Textarea name="notes" defaultValue={saved.notes ?? ""} rows={2} maxLength={300} error={fe.notes} /></Field>
        </section>

        <section className="checkout__block">
          <h2 className="h3"><em>03</em> Código de descuento</h2>
          <div className="promo">
            <Input name="promo_input" value={promo} onChange={(e) => { setPromo(e.target.value.toUpperCase()); setPct(0); setPromoMsg(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void applyPromo(); } }} placeholder="Ej.: HOLA10" aria-label="Código de descuento" aria-describedby={promoMsg ? "promo-msg" : undefined} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            <Btn type="button" variant="ghost" icon={false} loading={checking} onClick={applyPromo}>{checking ? "Validando…" : "Aplicar"}</Btn>
          </div>
          <p id="promo-msg" className={`field-msg ${promoMsg ? (pct > 0 ? "field-msg--ok" : "field-msg--error") : ""}`} aria-live="polite">{(pct > 0 && promoNote) || promoMsg || (t.promotion && !t.promotion.combinable ? `Opcional. Los códigos no se acumulan con el ${t.promotion.label}: aplicamos el que más te conviene.` : "Opcional. Se descuenta antes de pagar.")}</p>
        </section>

        <div className="checkout__terms">
          <label className="check check--dark">
            <input type="checkbox" name="terms" required defaultChecked={saved.terms === "on"} aria-invalid={Boolean(fe.terms)} aria-describedby={fe.terms ? "terms-msg" : undefined} />
            <span>Acepto los <a href="/terminos" target="_blank" rel="noopener">términos y condiciones</a> y la <a href="/privacidad" target="_blank" rel="noopener">política de privacidad</a>.</span>
          </label>
          {fe.terms ? <p id="terms-msg" className="field-msg field-msg--error" role="alert">{fe.terms}</p> : null}
        </div>
        {result.status === "error" && result.message ? <Banner tone="error">{result.message}</Banner> : null}
      </div>

      <aside className="checkout__aside">
        <h2 className="h3">Resumen</h2>
        <ul className="summary">
          {state.items.map((i, idx) => (
            <li key={lineKey(i)}>
              <span className="summary__img">{i.image ? <Image src={i.image} alt="" width={64} height={64} /> : null}<b>{i.quantity}</b></span>
              <span className="summary__name">{i.name}<small>{lineLabel(i)}</small>{i.instructions ? <small className="summary__note">Instrucciones: {i.instructions}</small> : null}<FreeTag free={t.freeUnits[idx] ?? 0} quantity={i.quantity} label={t.promotion?.label} /></span>
              <span className="summary__price">{formatCLP(i.price * i.quantity)}</span>
            </li>
          ))}
        </ul>
        <dl className="totals">
          <div><dt>Subtotal</dt><dd>{formatCLP(subtotal)}</dd></div>
          <PromoTotalRow totals={t} />
          {t.codeDiscount > 0 ? <div className="totals__off"><dt>Código {pct}%</dt><dd>−{formatCLP(t.codeDiscount)}</dd></div> : null}
          <div><dt>Despacho</dt><dd>{ship > 0 ? formatCLP(ship) : "Gratis"}</dd></div>
          <div className="totals__total"><dt>Total <small>IVA incluido</small></dt><dd>{formatCLP(total)}</dd></div>
        </dl>
        <PromoNudge items={state.items} promotions={promotions} now={t.now} />
        {ship > 0 ? <FreeShippingHint missing={freeShippingMin - (subtotal - discount)} min={freeShippingMin} /> : null}
        <Btn type="submit" size="lg" loading={pending} className="w-full">{pending ? "Reservando tu pedido…" : "Confirmar pedido"}</Btn>
        <ul className="assure">
          <li><LockIcon />Pago seguro con Webpay o Mercado Pago: tarjetas de crédito y débito o transferencia.</li>
          <li><HoldIcon />Al confirmar reservamos tus anteojos. No cobramos nada hasta que pagues.</li>
          <li><TruckIcon />Despacho a todo Chile: Región Metropolitana en 1 a 3 días hábiles; regiones, 2 a 5 días hábiles.</li>
        </ul>
      </aside>
    </form>
  );
}

/** Explica qué descuento quedó cuando hay código y promoción (no se acumulan si no es combinable). */
function codeVsPromoMessage(t: ReturnType<typeof useCartTotals>): string | null {
  if (t.codeLostTo) return `Tu código no se acumula con el ${t.codeLostTo.label}. Aplicamos el ${t.codeLostTo.label}, que te ahorra más (−${formatCLP(t.promoDiscount)}).`;
  if (t.promoLostTo) return `Aplicamos tu código (−${formatCLP(t.codeDiscount)}): te ahorra más que el ${t.promoLostTo.label} (−${formatCLP(t.promoPotential)}) y no se acumulan.`;
  if (t.codeApplied && t.promotion) return `Listo: ${t.codePct}% de descuento aplicado, además del ${t.promotion.label}.`;
  return null;
}

const LockIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
);
const HoldIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>
);
const TruckIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="1.6" /><circle cx="17.5" cy="18" r="1.6" /></svg>
);
