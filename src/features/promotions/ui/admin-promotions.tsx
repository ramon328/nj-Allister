"use client";
import { useActionState, useState, useTransition } from "react";
import { useHashOpen } from "@/features/admin/ui/use-hash";
import { Badge, Banner, Btn, Field, Input, Select } from "@/components/ui";
import { initialFormState } from "@/lib/form-state";
import { formatCLP } from "@/lib/format";
import type { CollectionRow, ProductKind, PromotionRow, PromotionScope, PromotionType } from "@/lib/supabase/database.types";
import { computeTotals, type PromotionRule } from "../compute";
import { savePromotion, setPromotionActive } from "../actions";
import { isoToChileLocal, PROMOTION_SCOPE_LABEL, PROMOTION_TYPE_LABEL } from "../schemas";

const KIND_LABEL: Record<ProductKind, string> = { sol: "Sol", optico: "Filtro azul / óptico", lectura: "Lectura" };
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" }) : "Sin término");

function status(p: PromotionRow, now: number): { label: string; tone: "ok" | "warn" | "neutral" | "bad" } {
  if (!p.active) return { label: "Inactiva", tone: "neutral" };
  if (Date.parse(p.starts_at) > now) return { label: "Programada", tone: "warn" };
  if (p.ends_at && Date.parse(p.ends_at) <= now) return { label: "Vencida", tone: "bad" };
  return { label: "Vigente", tone: "ok" };
}

function describe(p: Pick<PromotionRow, "type" | "buy_qty" | "free_qty" | "percent">): string {
  if (p.type === "percent_collection") return `${p.percent ?? 0}% automático`;
  return `Lleva ${p.buy_qty}, ${p.free_qty === 1 ? "el más barato gratis" : `${p.free_qty} más baratos gratis`}`;
}

export function AdminPromotions({ promotions, collections }: { promotions: PromotionRow[]; collections: Pick<CollectionRow, "id" | "name">[] }) {
  const [editing, setEditing] = useState<PromotionRow | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [now] = useState(() => Date.now());
  const colName = (id: string) => collections.find((c) => c.id === id)?.name ?? "—";
  const scope = (p: PromotionRow) =>
    p.applies_to === "all" ? "Toda la tienda" : p.applies_to === "collections" ? p.collection_ids.map(colName).join(", ") : p.kinds.map((k) => KIND_LABEL[k]).join(", ");
  const [creating, setCreating] = useHashOpen("nueva-promocion");
  const edit = (p: PromotionRow | null) => {
    setEditing(p);
    setFormKey((k) => k + 1);
    if (!p) setCreating(false);
    else requestAnimationFrame(() => document.getElementById("promo-auto-form")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <section className="stack" aria-labelledby="promos-auto">
      <div>
        <h2 className="h3" id="promos-auto">Promociones automáticas</h2>
        <p className="muted">Se aplican solas en el carro y el checkout, sin código. Si hay varias vigentes, gana la que más descuenta (no se suman entre sí). El servidor recalcula todo al crear el pedido.</p>
      </div>
      <div className="atable-wrap"><table className="atable">
        <thead><tr><th>Promoción</th><th>Regla</th><th>Aplica a</th><th>Vigencia (hora Chile)</th><th>Con códigos</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>
          {promotions.map((p) => {
            const st = status(p, now);
            return (
              <tr key={p.id}>
                <td><strong>{p.label}</strong><br /><small>{p.name}</small></td>
                <td>{describe(p)}</td>
                <td>{scope(p)}</td>
                <td className="nowrap"><small>{fmt(p.starts_at)} →<br />{fmt(p.ends_at)}</small></td>
                <td>{p.combinable_with_codes ? "Se suman" : "No se acumula"}</td>
                <td><Badge tone={st.tone}>{st.label}</Badge></td>
                <td className="num nowrap">
                  <button type="button" className="link-underline" onClick={() => edit(p)}>Editar</button>{" · "}
                  <ToggleActive id={p.id} active={p.active} />
                </td>
              </tr>
            );
          })}
          {promotions.length === 0 ? <tr><td colSpan={7} className="atable__empty">No hay promociones automáticas. Usa «Crear promoción».</td></tr> : null}
        </tbody>
      </table></div>
      <span id="nueva-promocion" />
      {editing || creating ? (
        <div id="promo-auto-form">
          <PromotionForm key={formKey} initial={editing} collections={collections} onCancel={() => edit(null)} />
        </div>
      ) : (
        <div><button type="button" className="btn btn--ghost" onClick={() => setCreating(true)}>+ Crear promoción automática</button></div>
      )}
    </section>
  );
}

function ToggleActive({ id, active }: { id: string; active: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button type="button" className={`link-underline${active ? " danger" : ""}`} disabled={pending} aria-busy={pending}
        onClick={() => { if (!active || confirm("¿Desactivar esta promoción? Deja de aplicarse de inmediato en la tienda.")) start(async () => { const r = await setPromotionActive(id, !active); setError(r.status === "error" ? r.message ?? "No se pudo guardar." : null); }); }}>
        {pending ? "Guardando…" : active ? "Desactivar" : "Activar"}
      </button>
      {error ? <small role="alert" className="danger"> {error}</small> : null}
    </>
  );
}

function PromotionForm({ initial, collections, onCancel }: { initial: PromotionRow | null; collections: Pick<CollectionRow, "id" | "name">[]; onCancel?: () => void }) {
  const [state, action, pending] = useActionState(savePromotion, initialFormState);
  const fe = state.fieldErrors ?? {};
  const [type, setType] = useState<PromotionType>(initial?.type ?? "buy_x_get_y");
  const [scope, setScope] = useState<PromotionScope>(initial?.applies_to ?? "all");
  const [buy, setBuy] = useState(initial?.buy_qty ?? 2);
  const [free, setFree] = useState(initial?.free_qty ?? 1);
  const [percent, setPercent] = useState(initial?.percent ?? 20);
  const [combinable, setCombinable] = useState(initial?.combinable_with_codes ?? false);
  const [label, setLabel] = useState(initial?.label ?? "2x1");

  return (
    <form action={action} className="aform" noValidate>
      <div><h3 className="h4">{initial ? `Editar «${initial.name}»` : "Nueva promoción automática"}</h3></div>
      {initial ? <input type="hidden" name="id" value={initial.id} /> : null}
      <div className="aform__grid">
        <Field label="Nombre interno" name="name" error={fe.name}><Input name="name" defaultValue={initial?.name ?? ""} placeholder="2x1 Navidad" required error={fe.name} /></Field>
        <Field label="Etiqueta para el cliente" name="label" hint="Se ve en carro, checkout y pedido: «2x1 aplicado»." error={fe.label}><Input name="label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} required error={fe.label} /></Field>
        <Field label="Tipo" name="type" error={fe.type}>
          <Select name="type" value={type} onChange={(e) => setType(e.target.value as PromotionType)}>
            {(Object.keys(PROMOTION_TYPE_LABEL) as PromotionType[]).map((t) => <option key={t} value={t}>{PROMOTION_TYPE_LABEL[t]}</option>)}
          </Select>
        </Field>
        {type === "buy_x_get_y" ? (
          <div className="aform__grid">
            <Field label="Lleva (unidades)" name="buy_qty" error={fe.buy_qty}><Input name="buy_qty" type="number" min={2} max={10} value={buy} onChange={(e) => setBuy(Number(e.target.value))} error={fe.buy_qty} /></Field>
            <Field label="Gratis (más baratas)" name="free_qty" error={fe.free_qty}><Input name="free_qty" type="number" min={1} max={9} value={free} onChange={(e) => setFree(Number(e.target.value))} error={fe.free_qty} /></Field>
          </div>
        ) : (
          <Field label="% de descuento" name="percent" error={fe.percent}><Input name="percent" type="number" min={1} max={90} value={percent} onChange={(e) => setPercent(Number(e.target.value))} error={fe.percent} /></Field>
        )}
        <Field label="Empieza (hora Chile)" name="starts_at" error={fe.starts_at}><Input name="starts_at" type="datetime-local" defaultValue={isoToChileLocal(initial?.starts_at ?? new Date().toISOString())} required error={fe.starts_at} /></Field>
        <Field label="Termina (hora Chile)" name="ends_at" hint="Vacío = sin término." error={fe.ends_at}><Input name="ends_at" type="datetime-local" defaultValue={isoToChileLocal(initial?.ends_at ?? null)} error={fe.ends_at} /></Field>
        <Field label="Aplica a" name="applies_to" error={fe.applies_to}>
          <Select name="applies_to" value={scope} onChange={(e) => setScope(e.target.value as PromotionScope)}>
            {(Object.keys(PROMOTION_SCOPE_LABEL) as PromotionScope[]).map((s) => <option key={s} value={s}>{PROMOTION_SCOPE_LABEL[s]}</option>)}
          </Select>
        </Field>
        <Field label="Prioridad" name="priority" hint="Solo desempata promociones que descuentan lo mismo." error={fe.priority}><Input name="priority" type="number" min={-100} max={100} defaultValue={initial?.priority ?? 0} error={fe.priority} /></Field>
      </div>
      {scope === "collections" ? (
        <fieldset className="promo-fieldset"><legend className="field-label">Colecciones (se combinan entre sí)</legend>
          {collections.map((c) => <label key={c.id} className="check"><input type="checkbox" name="collection_ids" value={c.id} defaultChecked={initial?.collection_ids.includes(c.id)} /> <span>{c.name}</span></label>)}
          {fe.collection_ids ? <p className="field-msg field-msg--error" role="alert">{fe.collection_ids}</p> : null}
        </fieldset>
      ) : null}
      {scope === "kinds" ? (
        <fieldset className="promo-fieldset"><legend className="field-label">Tipos de producto</legend>
          {(Object.keys(KIND_LABEL) as ProductKind[]).map((k) => <label key={k} className="check"><input type="checkbox" name="kinds" value={k} defaultChecked={initial?.kinds.includes(k)} /> <span>{KIND_LABEL[k]}</span></label>)}
          {fe.kinds ? <p className="field-msg field-msg--error" role="alert">{fe.kinds}</p> : null}
        </fieldset>
      ) : null}
      <label className="check"><input type="checkbox" name="combinable_with_codes" checked={combinable} onChange={(e) => setCombinable(e.target.checked)} /> <span>Se suma a los códigos de descuento (si no, se aplica lo que más le conviene al cliente)</span></label>
      <label className="check"><input type="checkbox" name="active" defaultChecked={initial?.active ?? true} /> <span>Activa</span></label>

      <PromotionPreview rule={{ id: "preview", label: label || "Promo", type, buyQty: buy, freeQty: free, percent: type === "percent_collection" ? percent : null, startsAt: "1970-01-01T00:00:00Z", endsAt: null, combinable, priority: 0, createdAt: "1970-01-01T00:00:00Z", productIds: null }} />

      {state.message ? <Banner tone={state.status === "success" ? "success" : "error"}>{state.message}</Banner> : null}
      <div className="promo-actions">
        <Btn type="submit" loading={pending}>{initial ? "Guardar cambios" : "Crear promoción"}</Btn>
        {onCancel ? <button type="button" className="link-underline" onClick={onCancel}>{initial ? "Cancelar edición" : "Cancelar"}</button> : null}
      </div>
    </form>
  );
}

/** Vista previa con un carro de ejemplo (precios por unidad separados por coma) y un código opcional. */
function PromotionPreview({ rule }: { rule: PromotionRule }) {
  const [prices, setPrices] = useState("29990, 19990, 39990");
  const [codePct, setCodePct] = useState(10);
  const units = prices.split(/[,;\s]+/).map((s) => Number(s.replace(/\./g, ""))).filter((n) => Number.isInteger(n) && n > 0).slice(0, 12);
  const lines = units.map((p, i) => ({ productId: `ejemplo-${i}`, unitPrice: p, quantity: 1 }));
  const base = { lines, rules: [rule], freeShippingMin: 0, shipping: 0, now: 0 };
  const plain = computeTotals(base);
  const withCode = computeTotals({ ...base, codePct });
  return (
    <div className="promo-preview">
      <p className="field-label">Vista previa (toda la tienda, sin despacho)</p>
      <div className="aform__grid">
        <Field label="Carro de ejemplo: precio de cada par" name="preview_prices" hint="Separados por coma."><Input name="preview_prices" value={prices} onChange={(e) => setPrices(e.target.value)} form="__none" /></Field>
        <Field label="Y si además usa un código de (%)" name="preview_code"><Input name="preview_code" type="number" min={0} max={90} value={codePct} onChange={(e) => setCodePct(Number(e.target.value) || 0)} form="__none" /></Field>
      </div>
      {units.length === 0 ? <p className="muted">Escribe al menos un precio.</p> : (
        <ul className="promo-preview__list">
          <li>Subtotal {formatCLP(plain.subtotal)} → {rule.label}: <strong>−{formatCLP(plain.promoDiscount)}</strong> → paga <strong>{formatCLP(plain.total)}</strong>{plain.freeUnits.some((f) => f > 0) ? ` (gratis: ${lines.filter((_, i) => plain.freeUnits[i] > 0).map((l) => formatCLP(l.unitPrice)).join(", ")})` : ""}</li>
          {codePct > 0 ? (
            <li>Con código {codePct}%: {withCode.codeApplied && withCode.promotion ? `se suman (−${formatCLP(withCode.discount)})` : withCode.codeApplied ? `gana el código (−${formatCLP(withCode.codeDiscount)})` : `gana ${rule.label} (−${formatCLP(withCode.promoDiscount)}); el código no se usa`} → paga <strong>{formatCLP(withCode.total)}</strong></li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
