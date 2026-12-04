"use client";
import { useId, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Btn } from "@/components/ui";
import { formatCLP } from "@/lib/format";
import type { ProductOption, ProductRow, ProductVariant } from "@/lib/supabase/database.types";
import { INSTRUCTIONS_MAX, lensInfoParts, resolveSelection } from "@/features/catalog/options";
import { cart } from "../store";

type BuyProduct = Pick<ProductRow, "id" | "slug" | "name" | "sku" | "color_label" | "price_clp" | "compare_price_clp" | "image_url" | "variants" | "stock"> & { options?: ProductOption[] };

/** "Aumento" → "Selecciona el aumento para lectura"; otras opciones, genérico. */
const optionPrompt = (name: string) => (/aumento/i.test(name) ? "Selecciona el aumento para lectura" : `Selecciona ${name.toLowerCase()}`);

export function AddToCart({ product, aside, lensInfo }: { product: BuyProduct; aside?: ReactNode; lensInfo?: string | null }) {
  const router = useRouter();
  const uid = useId();
  const variants = (product.variants ?? []) as ProductVariant[];
  const options = product.options ?? [];
  const [variant, setVariant] = useState<string>(variants.find((v) => v.available !== false)?.title ?? "");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [helpOpen, setHelpOpen] = useState<string | null>(null);
  const [instructions, setInstructions] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const [cartFull, setCartFull] = useState(false);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [buying, setBuying] = useState(false);
  const out = product.stock <= 0;
  const lens = lensInfoParts(lensInfo);
  const sel = resolveSelection(options, picked);
  const unitPrice = product.price_clp + (sel.ok ? sel.delta : 0);

  function pick(name: string, value: string) {
    setPicked((p) => ({ ...p, [name]: value }));
    setMissing((m) => m.filter((n) => n !== name));
  }

  /** Agrega la línea; si falta una opción obligatoria, marca el grupo y lleva el foco ahí. */
  function addLine(openDrawer: boolean): boolean {
    if (out) return false;
    const r = resolveSelection(options, picked);
    if (!r.ok) {
      const lacking = options.filter((o) => o.required !== false && !picked[o.name]).map((o) => o.name);
      setMissing(lacking.length ? lacking : [r.option]);
      const first = document.getElementById(`${uid}-opt-${options.findIndex((o) => o.name === (lacking[0] ?? r.option))}`);
      first?.scrollIntoView({ block: "center", behavior: "smooth" });
      first?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
      return false;
    }
    const ok = cart.add(
      {
        productId: product.id, slug: product.slug, name: product.name, sku: product.sku, colorLabel: product.color_label,
        variant: variants.length ? variant : null,
        options: r.selected.length ? r.selected : undefined,
        instructions: instructions.trim() || null,
        price: product.price_clp + r.delta, comparePrice: product.compare_price_clp, image: product.image_url,
      },
      qty,
      { openDrawer },
    );
    setCartFull(!ok);
    return ok;
  }

  function add() {
    if (!addLine(true)) return;
    setAdded(true);
    setTimeout(() => setAdded(false), 1800);
  }

  function buyNow() {
    if (!addLine(false)) return;
    setBuying(true);
    router.push("/checkout");
  }

  return (
    <div className="buy">
      {lens.lead.length || lens.bullets.length ? (
        <section className="lens" aria-labelledby={`${uid}-lens`}>
          <h2 id={`${uid}-lens`} className="lens__title">Características de los cristales</h2>
          {lens.lead.map((l) => <p key={l} className="lens__lead">{l}</p>)}
          {lens.bullets.length ? <ul className="lens__list">{lens.bullets.map((b) => <li key={b}>{b}</li>)}</ul> : null}
        </section>
      ) : null}
      {variants.length > 0 ? (
        <div className="buy__variants" role="radiogroup" aria-label="Opción">
          <p className="field-label">Fuerza óptica</p>
          <div className="chips">
            {variants.map((v) => (
              <button key={v.title} type="button" role="radio" aria-checked={variant === v.title} className={`chip ${variant === v.title ? "is-on" : ""}`} disabled={v.available === false} onClick={() => setVariant(v.title)}>
                {v.title}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {options.map((o, n) => {
        const groupId = `${uid}-opt-${n}`;
        const helpId = `${groupId}-help`;
        const errId = `${groupId}-err`;
        const isMissing = missing.includes(o.name);
        return (
          <fieldset key={o.name} id={groupId} className={`buy__opt ${isMissing ? "has-error" : ""}`} aria-describedby={isMissing ? errId : undefined} aria-invalid={isMissing || undefined}>
            <legend className="buy__opt-head">
              <span className="field-label">{optionPrompt(o.name)}{o.required !== false ? <span className="sr-only"> (obligatorio)</span> : null}</span>
              {o.help ? (
                <button type="button" className="buy__help" aria-expanded={helpOpen === o.name} aria-controls={helpId} onClick={() => setHelpOpen((h) => (h === o.name ? null : o.name))}>
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="10" cy="10" r="8.25" /><path d="M7.75 7.6a2.3 2.3 0 0 1 4.45.6c0 1.55-2.2 1.9-2.2 3.3" strokeLinecap="round" /><circle cx="10" cy="14.4" r="0.6" fill="currentColor" stroke="none" /></svg>
                  <span className="sr-only">¿Qué aumento elijo?</span>
                </button>
              ) : null}
            </legend>
            {o.help ? <p id={helpId} className="buy__help-text" hidden={helpOpen !== o.name}>{o.help}</p> : null}
            <div className="chips buy__chips">
              {o.values.map((v) => {
                const on = picked[o.name] === v.label;
                return (
                  <label key={v.label} className={`chip chip--opt ${on ? "is-on" : ""}`}>
                    <input type="radio" className="sr-only" name={`${groupId}-r`} value={v.label} checked={on} onChange={() => pick(o.name, v.label)} required={o.required !== false} />
                    <span>{v.label}</span>
                    {v.hint ? <small>{v.hint}</small> : null}
                    {v.price_delta_clp ? <small>+{formatCLP(v.price_delta_clp)}</small> : null}
                  </label>
                );
              })}
            </div>
            {isMissing ? <p id={errId} className="field-msg field-msg--error" role="alert">Elige {/aumento/i.test(o.name) ? "el aumento (o Neutros si no usas lentes de lectura)" : `una opción de ${o.name.toLowerCase()}`} para continuar.</p> : null}
          </fieldset>
        );
      })}
      {options.length > 0 ? (
        <div className="buy__notes">
          <label htmlFor={`${uid}-notes`} className="field-label">Instrucciones especiales del pedido <span className="buy__optional">Opcional</span></label>
          <textarea id={`${uid}-notes`} className="input input--area buy__textarea" rows={2} maxLength={INSTRUCTIONS_MAX} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Ej.: es para regalo, o tu distancia pupilar si la sabes." aria-describedby={`${uid}-notes-msg`} />
          <p id={`${uid}-notes-msg`} className="field-msg">Para este anteojo. Las indicaciones de entrega se escriben al pagar. {instructions.length > INSTRUCTIONS_MAX - 60 ? `${instructions.length}/${INSTRUCTIONS_MAX}` : null}</p>
        </div>
      ) : null}
      {sel.ok && sel.delta > 0 ? <p className="buy__total">Precio con tu selección: <strong>{formatCLP(unitPrice)}</strong></p> : null}
      <div className="buy__row">
        <div className="qty qty--lg" role="group" aria-label="Cantidad">
          <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Menos" disabled={qty <= 1}>−</button>
          <span>{qty}</span>
          <button type="button" onClick={() => setQty((q) => Math.min(Math.max(1, product.stock), q + 1))} aria-label="Más" disabled={qty >= product.stock}>+</button>
        </div>
        <Btn type="button" size="lg" onClick={add} disabled={out} className="buy__btn">
          {out ? "Agotado" : added ? "Agregado ✓" : "Agregar al carro"}
        </Btn>
        {aside}
      </div>
      {!out ? (
        <Btn type="button" variant="ghost" size="lg" icon={false} onClick={buyNow} loading={buying} className="buy__now">Comprar ahora</Btn>
      ) : null}
      {cartFull ? <p className="field-msg field-msg--error" role="alert">Tu carro ya tiene 20 productos distintos. Paga o quita alguno para agregar más.</p> : null}
      {!out && product.stock <= 3 ? <p className="buy__stock">Quedan {product.stock} unidades.</p> : null}
    </div>
  );
}
