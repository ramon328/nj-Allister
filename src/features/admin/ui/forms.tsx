"use client";
import { useActionState, useState, useTransition } from "react";
import { Badge, Banner, Btn, Field, Input, Select, Textarea } from "@/components/ui";
import { initialFormState, type FormState } from "@/lib/form-state";
import { SaveBar, useSaveForm } from "./save-bar";
import { useHashOpen } from "./use-hash";
import { formatCLP } from "@/lib/format";
import type { CollectionRow, OrderView, PromoCodeRow, ShopSettingsRow } from "@/lib/supabase/database.types";
import { deletePromo, saveCollection, savePromo, saveSettings, setProductStock } from "@/features/catalog/actions";
import { adminUpdateOrder, refundOrderPayment } from "@/features/orders/actions";
import { ORDER_STATUS_LABEL, ORDER_TRANSITIONS } from "@/features/orders/schemas";

export function AdminOrderForm({ order, superadmin }: { order: OrderView; superadmin: boolean }) {
  const [state, action, pending] = useActionState(adminUpdateOrder, initialFormState);
  const [refund, setRefund] = useState<FormState>(initialFormState);
  const [refunding, startRefund] = useTransition();
  const options = [order.status, ...ORDER_TRANSITIONS[order.status]];
  return (
    <div className="aform aform--side">
      <form action={action} noValidate>
        <input type="hidden" name="id" value={order.id} />
        <Field label="Estado" name="status">
          <Select name="status" defaultValue={order.status}>{options.map((s) => <option key={s} value={s}>{ORDER_STATUS_LABEL[s].label}</option>)}</Select>
        </Field>
        {order.status === "pending" ? <Field label="Despacho (CLP)" name="shipping_clp" hint="Se recalcula el total y el link de pago."><Input name="shipping_clp" type="number" min={0} defaultValue={order.shipping_clp} /></Field> : null}
        <Field label="N° de seguimiento" name="tracking" hint="Se incluye en el correo de envío."><Input name="tracking" defaultValue={order.tracking ?? ""} /></Field>
        <Field label="Notas internas" name="admin_notes"><Textarea name="admin_notes" rows={3} defaultValue={order.admin_notes ?? ""} /></Field>
        {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
        {state.status === "success" && state.message ? <Banner tone="success">{state.message}</Banner> : null}
        <Btn type="submit" loading={pending}>Guardar</Btn>
      </form>
      {superadmin && order.payment_id && order.payment_method === "mercadopago" && ["paid", "preparing", "cancelled"].includes(order.status) ? (
        <div className="aform__refund">
          <h3 className="h4">Reembolso Mercado Pago</h3>
          <p className="muted">Pedido pagado con Mercado Pago (antes de Flow). Pago {order.payment_id} · {formatCLP(order.payment_amount_clp ?? order.total_clp)}</p>
          <Btn type="button" variant="ghost" className="btn--danger" loading={refunding} onClick={() => { if (confirm("¿Reembolsar el total en Mercado Pago? Esta acción no se puede deshacer.")) startRefund(async () => setRefund(await refundOrderPayment(order.id))); }}>Reembolsar total</Btn>
          {refund.message ? <Banner tone={refund.status === "success" ? "success" : "error"}>{refund.message}</Banner> : null}
        </div>
      ) : null}
    </div>
  );
}

export function CollectionForm({ c }: { c?: CollectionRow }) {
  const { formRef, state, action, pending, dirty, onChange, discard } = useSaveForm(saveCollection, initialFormState);
  const fe = state.fieldErrors ?? {};
  const formId = `col-form-${c?.id ?? "nueva"}`;
  // Varias colecciones se editan en la misma página: ids únicos para que cada label apunte a su input.
  const id = (field: string) => `col-${c?.id ?? "nueva"}-${field}`;
  return (
    <form action={action} className="aform" noValidate id={formId} ref={formRef} onChange={onChange}>
      {c ? <input type="hidden" name="id" value={c.id} /> : null}
      <div className="aform__grid">
        <Field label="Nombre" name={id("name")} error={fe.name}><Input id={id("name")} name="name" defaultValue={c?.name ?? ""} required error={fe.name} /></Field>
        <Field label="Dirección web" name={id("slug")} hint="Aparece en el enlace: /coleccion?c=…" error={fe.slug}><Input id={id("slug")} name="slug" defaultValue={c?.slug ?? ""} required error={fe.slug} /></Field>
        <Field label="Subtítulo" name={id("tagline")} error={fe.tagline}><Input id={id("tagline")} name="tagline" defaultValue={c?.tagline ?? ""} error={fe.tagline} /></Field>
        <Field label="Etiqueta (ej. 40% OFF)" name={id("badge")} error={fe.badge}><Input id={id("badge")} name="badge" defaultValue={c?.badge ?? ""} error={fe.badge} /></Field>
        <Field label="Imagen (enlace)" name={id("image_url")} error={fe.image_url}><Input id={id("image_url")} name="image_url" defaultValue={c?.image_url ?? ""} error={fe.image_url} /></Field>
        <Field label="Orden" name={id("sort")} error={fe.sort}><Input id={id("sort")} name="sort" type="number" defaultValue={c?.sort ?? 0} error={fe.sort} /></Field>
      </div>
      <Field label="Descripción" name={id("description")} hint="Texto corto de la tarjeta en la portada." error={fe.description}><Textarea id={id("description")} name="description" rows={3} defaultValue={c?.description ?? ""} error={fe.description} /></Field>
      <Field label="Introducción de la página" name={id("intro")} hint="Se muestra bajo el título de la colección. Vacío = usa la descripción." error={fe.intro}><Textarea id={id("intro")} name="intro" rows={4} defaultValue={c?.intro ?? ""} error={fe.intro} /></Field>
      <div className="aform__grid">
        <Field label="Banner de la página (enlace)" name={id("banner_url")} hint="Foto ancha bajo la introducción. Vacío = sin banner." error={fe.banner_url}><Input id={id("banner_url")} name="banner_url" defaultValue={c?.banner_url ?? ""} error={fe.banner_url} /></Field>
        <Field label="Título SEO" name={id("seo_title")} error={fe.seo_title}><Input id={id("seo_title")} name="seo_title" defaultValue={c?.seo_title ?? ""} error={fe.seo_title} /></Field>
      </div>
      <Field label="Descripción SEO" name={id("seo_description")} error={fe.seo_description}><Textarea id={id("seo_description")} name="seo_description" rows={2} defaultValue={c?.seo_description ?? ""} error={fe.seo_description} /></Field>
      <label className="check"><input type="checkbox" name="active" defaultChecked={c?.active ?? true} /> <span>Visible en la tienda</span></label>
      {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
      <SaveBar dirty={dirty || !c} pending={pending} onDiscard={discard} formId={formId} label={c ? "Cambios sin guardar" : "Colección nueva"} saveLabel={c ? "Guardar" : "Crear colección"} />
    </form>
  );
}

export function SettingsForm({ s }: { s: ShopSettingsRow }) {
  const { formRef, state, action, pending, dirty, onChange, discard } = useSaveForm(saveSettings, initialFormState);
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="aform" noValidate id="settings-form" ref={formRef} onChange={onChange}>
      <div className="aform__grid">
        <Field label="Costo de despacho (CLP)" name="shipping_clp" error={fe.shipping_clp}><Input name="shipping_clp" type="number" min={0} inputMode="numeric" defaultValue={s.shipping_clp} error={fe.shipping_clp} /></Field>
        <Field label="Envío gratis desde (CLP)" name="free_shipping_min_clp" hint="Pon 0 para que el envío sea gratis en todas las compras." error={fe.free_shipping_min_clp}><Input name="free_shipping_min_clp" type="number" min={0} inputMode="numeric" defaultValue={s.free_shipping_min_clp} error={fe.free_shipping_min_clp} /></Field>
        <Field label="WhatsApp (solo números, con 56)" name="whatsapp" hint="Es el mismo de Contenido del sitio → Marca y contacto (se sincronizan)." error={fe.whatsapp}><Input name="whatsapp" inputMode="numeric" defaultValue={s.whatsapp ?? ""} error={fe.whatsapp} /></Field>
      </div>
      <Field label="Barra de anuncios (una frase por línea)" name="announcement" error={fe.announcement}><Textarea name="announcement" rows={4} defaultValue={s.announcement.join("\n")} error={fe.announcement} /></Field>
      {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
      <SaveBar dirty={dirty} pending={pending} onDiscard={discard} formId="settings-form" />
    </form>
  );
}

export function PromoForm({ codes }: { codes: PromoCodeRow[] }) {
  const { formRef, state, action, pending, dirty, onChange, discard } = useSaveForm(savePromo, initialFormState);
  const fe = state.fieldErrors ?? {};
  const [formOpen, setFormOpen] = useHashOpen("nuevo-codigo");
  return (
    <div className="stack">
      <div className="atable-wrap"><table className="atable">
        <thead><tr><th>Código</th><th className="num">Descuento</th><th className="num">Mínimo</th><th className="num">Usos</th><th>Vence</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>
          {codes.map((c) => (
            <tr key={c.code}>
              <td><strong>{c.code}</strong></td>
              <td className="num">{c.discount_pct}%</td>
              <td className="num">{c.min_subtotal_clp ? formatCLP(c.min_subtotal_clp) : "—"}</td>
              <td className="num">{c.uses}{c.max_uses ? ` / ${c.max_uses}` : ""}</td>
              <td className="nowrap">{c.expires_at ? new Date(c.expires_at).toLocaleDateString("es-CL") : "—"}</td>
              <td>{c.active ? <Badge tone="ok">Activo</Badge> : <Badge>Inactivo</Badge>}</td>
              <td className="num"><PromoDelete code={c.code} /></td>
            </tr>
          ))}
          {codes.length === 0 ? <tr><td colSpan={7} className="atable__empty">Aún no hay códigos. Usa «Crear código».</td></tr> : null}
        </tbody>
      </table></div>
      {formOpen || dirty || state.status === "error" ? null : <div><button type="button" className="btn btn--ghost" onClick={() => setFormOpen(true)}>+ Crear código</button></div>}
      <span id="nuevo-codigo" />
      <form action={action} className="aform" noValidate id="promo-form" ref={formRef} onChange={onChange} hidden={!(formOpen || dirty || state.status === "error")}>
        <div className="aform__head"><h2 className="h4">Nuevo código</h2><p className="muted">Para editar uno existente, escribe el mismo código.</p></div>
        <div className="aform__grid">
          <Field label="Código" name="code" error={fe.code}><Input name="code" placeholder="VERANO20" required error={fe.code} /></Field>
          <Field label="% descuento" name="discount_pct" error={fe.discount_pct}><Input name="discount_pct" type="number" min={1} max={90} defaultValue={10} error={fe.discount_pct} /></Field>
          <Field label="Compra mínima (CLP)" name="min_subtotal_clp" error={fe.min_subtotal_clp}><Input name="min_subtotal_clp" type="number" min={0} defaultValue={0} error={fe.min_subtotal_clp} /></Field>
          <Field label="Usos máximos" name="max_uses" hint="Vacío = ilimitado" error={fe.max_uses}><Input name="max_uses" type="number" min={1} error={fe.max_uses} /></Field>
          <Field label="Vence" name="expires_at" error={fe.expires_at}><Input name="expires_at" type="date" error={fe.expires_at} /></Field>
        </div>
        <label className="check"><input type="checkbox" name="active" defaultChecked /> <span>Activo</span></label>
        {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
        <Btn type="submit" loading={pending}>Guardar código</Btn>
        <SaveBar dirty={dirty} pending={pending} onDiscard={discard} formId="promo-form" label="Código sin guardar" saveLabel="Guardar código" />
      </form>
    </div>
  );
}

function PromoDelete({ code }: { code: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="link-underline danger" disabled={pending} aria-busy={pending} onClick={() => { if (confirm(`¿Borrar el código ${code}? Esta acción no se puede deshacer.`)) start(() => deletePromo(code)); }}>
      {pending ? "Borrando…" : "Borrar"}
    </button>
  );
}

export function StockInline({ id, stock }: { id: string; stock: number }) {
  const [v, setV] = useState(stock);
  const [saving, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const dirty = v !== stock;
  return (
    <span className="stockinline">
      <input type="number" min={0} inputMode="numeric" value={v} onChange={(e) => { setV(Number(e.target.value)); setError(null); }} className={`input input--sm${error ? " is-invalid" : ""}`} aria-label="Stock" aria-invalid={Boolean(error)} title={error ?? undefined} />
      {dirty ? (
        <button type="button" className="chip chip--sm is-on" disabled={saving} aria-busy={saving} onClick={() => start(async () => { const r = await setProductStock(id, v); setError(r.status === "error" ? r.message ?? "No se pudo guardar." : null); })}>
          {saving ? "Guardando…" : "Guardar"}
        </button>
      ) : null}
      {error ? <small className="stockinline__err" role="alert">{error}</small> : null}
    </span>
  );
}
