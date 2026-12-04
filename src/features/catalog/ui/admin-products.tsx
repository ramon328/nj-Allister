"use client";
import { useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { SafeImage } from "./safe-image";
import { StockInline } from "@/features/admin/ui/forms";
import { Badge } from "@/components/ui";
import { formatCLP, pctOff } from "@/lib/format";
import type { CollectionView, OptionPresetRow } from "@/lib/supabase/database.types";
import type { AdminProduct } from "../queries";
import { bulkProducts, type BulkProductOp } from "../actions";
import { BulkBar, Check, bulkStyles as b, useSelection } from "@/features/admin/ui/bulk";
import { useConfirm } from "@/features/admin/ui/confirm";
import { btn } from "@/features/admin/ui/page";
import { toast } from "@/features/admin/ui/toast";

const KIND: Record<string, string> = { sol: "Sol", optico: "Óptico", lectura: "Lectura" };
const VIEW_KEY = "allister.admin.products.view";
type View = "grid" | "list";

/* Preferencia lista / tarjetas en localStorage, sin parpadeo de hidratación. Por defecto lista, como Shopify. */
const viewListeners = new Set<() => void>();
const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
};
function setView(v: View) {
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* sin storage: solo esta vista */ }
  viewListeners.forEach((l) => l());
}
const useView = () => useSyncExternalStore((l) => { viewListeners.add(l); return () => viewListeners.delete(l); }, readView, () => "list" as View);

function StockPill({ stock }: { stock: number }) {
  if (stock <= 0) return <span className="apill apill--bad">Agotado</span>;
  if (stock <= 3) return <span className="apill apill--warn">Quedan {stock}</span>;
  return <span className="apill apill--ok">En stock · {stock}</span>;
}

function Status({ p }: { p: AdminProduct }) {
  // Mismos nombres que Shopify: Activo (se ve en la tienda) / Borrador (oculto).
  return p.active ? (p.featured ? <Badge tone="accent">Destacado</Badge> : <span className="tag tag--ok tag--live">Activo</span>) : <Badge tone="info">Borrador</Badge>;
}

export function AdminProducts({ items, collections, presets = [], emptyText }: { items: AdminProduct[]; collections: CollectionView[]; presets?: OptionPresetRow[]; emptyText: string }) {
  const view = useView();
  const colName = new Map(collections.map((c) => [c.id, c.name]));
  const sel = useSelection(items.map((p) => p.id));
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const router = useRouter();

  async function run(action: BulkProductOp, title: string, body: string, danger = false) {
    if (!(await confirm({ title, body, confirmLabel: sel.count === 1 ? "Aplicar a 1 producto" : `Aplicar a ${sel.count} productos`, danger }))) return;
    start(async () => {
      const r = await bulkProducts(sel.ids, action);
      toast(r.message ?? "Listo.", r.status === "success" ? "ok" : "error");
      if (r.status === "success") { sel.clear(); router.refresh(); }
    });
  }
  const n = sel.count;
  const many = `${n} ${n === 1 ? "producto" : "productos"}`;

  return (
    <div className="aprods">
      {n ? (
        <div className="aprods__bulk">
          <BulkBar count={n} all={sel.all} some={sel.some} onToggleAll={sel.toggleAll} noun={["producto", "productos"]}>
            <button type="button" className={btn.secondary} disabled={pending} onClick={() => run({ op: "mostrar" }, `¿Mostrar ${many} en la tienda?`, "Quedan visibles en el catálogo y en sus colecciones.")}>Mostrar</button>
            <button type="button" className={btn.secondary} disabled={pending} onClick={() => run({ op: "ocultar" }, `¿Ocultar ${many}?`, "Dejan de verse en la tienda. No se borran y puedes volver a mostrarlos.", true)}>Ocultar</button>
            <select className={`input input--sm input--select ${b.select}`} aria-label="Agregar a colección" value="" disabled={pending} onChange={(e) => { const c = collections.find((x) => x.id === e.target.value); if (c) void run({ op: "coleccion-agregar", collectionId: c.id }, `¿Agregar ${many} a ${c.name}?`, "Se suman a la colección; no se quitan de las que ya tenían."); }}>
              <option value="">Agregar a colección…</option>
              {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className={`input input--sm input--select ${b.select}`} aria-label="Quitar de colección" value="" disabled={pending} onChange={(e) => { const c = collections.find((x) => x.id === e.target.value); if (c) void run({ op: "coleccion-quitar", collectionId: c.id }, `¿Quitar ${many} de ${c.name}?`, "Siguen en la tienda, solo salen de esa colección."); }}>
              <option value="">Quitar de colección…</option>
              {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {presets.length ? (
              <select className={`input input--sm input--select ${b.select}`} aria-label="Aplicar preset de opciones" value="" disabled={pending} onChange={(e) => { const p = presets.find((x) => x.id === e.target.value); if (p) void run({ op: "preset", presetId: p.id }, `¿Aplicar "${p.name}" a ${many}?`, "Se copian las opciones del preset (p. ej. Aumento) y reemplazan las que tenían."); }}>
                <option value="">Aplicar preset…</option>
                {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ) : null}
          </BulkBar>
        </div>
      ) : null}
      {dialog}
      <div className="aprods__toggle" role="radiogroup" aria-label="Vista">
        <button type="button" role="radio" aria-checked={view === "list"} className={`chip chip--sm ${view === "list" ? "is-on" : ""}`} onClick={() => setView("list")}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5h12M4 10h12M4 15h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>Lista
        </button>
        <button type="button" role="radio" aria-checked={view === "grid"} className={`chip chip--sm ${view === "grid" ? "is-on" : ""}`} onClick={() => setView("grid")}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="11" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="3" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="11" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>Tarjetas
        </button>
      </div>

      {items.length === 0 ? (
        <div className="aprods__empty"><p>{emptyText}</p><Link href="/admin/productos" className="link-underline">Quitar filtros</Link></div>
      ) : view === "grid" ? (
        <ul className="agrid" aria-label="Productos">
          {items.map((p) => {
            const off = pctOff(p.price_clp, p.compare_price_clp);
            const hover = p.gallery_images[0];
            const opt = p.options[0]?.name;
            return (
              <li key={p.id} className={`acardp ${p.active ? "" : "is-hidden"} ${sel.selected.has(p.id) ? "is-selected" : ""}`}>
                <span className="acardp__check"><Check checked={sel.selected.has(p.id)} onChange={() => sel.toggle(p.id)} label={`Seleccionar ${p.name}`} /></span>
                <a href={`/admin/productos/${p.id}`} className="acardp__link" aria-label={`Editar ${p.name}`}>
                  <figure className="acardp__media pcard__media">
                    {p.image_url ? <SafeImage src={p.image_url} alt="" width={400} height={400} sizes="(max-width: 600px) 50vw, 20vw" className="pcard__img" /> : <span className="pcard__ph" />}
                    {hover ? <SafeImage src={hover} alt="" width={400} height={400} sizes="(max-width: 600px) 50vw, 20vw" className="pcard__img pcard__img--alt" aria-hidden="true" fallback={null} /> : null}
                    <span className="acardp__status"><Status p={p} /></span>
                    {off > 0 ? <span className="badge badge--accent">−{off}%</span> : null}
                  </figure>
                  <div className="acardp__body">
                    <p className="acardp__name">{p.name}</p>
                    <p className="acardp__meta">{p.sku}{p.color_label ? ` · ${p.color_label}` : ""}</p>
                    <p className="acardp__price"><span>{formatCLP(p.price_clp)}</span>{p.compare_price_clp ? <s>{formatCLP(p.compare_price_clp)}</s> : null}</p>
                    <div className="acardp__tags">
                      <StockPill stock={p.stock} />
                      <span className="apill">{KIND[p.kind]}</span>
                      {p.collection_ids.map((c) => colName.get(c)).filter(Boolean).slice(0, 2).map((n) => <span key={n} className="apill">{n}</span>)}
                      {opt ? <span className="apill apill--opt">{opt}</span> : null}
                    </div>
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="atable-wrap"><table className="atable">
          <thead><tr><th className={b.sel}><Check checked={sel.all} indeterminate={sel.some} onChange={sel.toggleAll} label="Seleccionar todos los productos de esta página" /></th><th><span className="sr-only">Foto</span></th><th>Producto</th><th>Estado</th><th className="num">Inventario</th><th className="num">Precio</th><th>Tipo</th><th>Colección</th><th>SKU</th></tr></thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id} className={`${p.stock <= 2 ? "is-low" : ""} ${sel.selected.has(p.id) ? b.isSel : ""}`}>
                <td className={b.sel}><Check checked={sel.selected.has(p.id)} onChange={() => sel.toggle(p.id)} label={`Seleccionar ${p.name}`} /></td>
                <td className="atable__img">{p.image_url ? <Image src={p.image_url} alt="" width={48} height={48} /> : <span className="atable__ph" aria-hidden="true" />}</td>
                <td><a href={`/admin/productos/${p.id}`} className="link-underline">{p.name}</a><br /><small>{[p.color_label, p.options[0]?.name].filter(Boolean).join(" · ")}</small></td>
                <td><Status p={p} /></td>
                <td className="num"><StockInline id={p.id} stock={p.stock} /></td>
                <td className="num">{formatCLP(p.price_clp)}{p.compare_price_clp ? <><br /><s className="atable__was">{formatCLP(p.compare_price_clp)}</s></> : null}</td>
                <td>{KIND[p.kind] ?? p.kind}</td>
                <td>{p.collection_ids.map((c) => colName.get(c)).filter(Boolean)[0] ?? <span className="muted">—</span>}</td>
                <td className="nowrap">{p.sku}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}
