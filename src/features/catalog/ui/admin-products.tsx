"use client";
import { useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { SafeImage } from "./safe-image";
import { StockInline } from "@/features/admin/ui/forms";
import { Badge } from "@/components/ui";
import { formatCLP, pctOff } from "@/lib/format";
import type { CollectionView } from "@/lib/supabase/database.types";
import type { AdminProduct } from "../queries";

const KIND: Record<string, string> = { sol: "Sol", optico: "Óptico", lectura: "Lectura" };
const VIEW_KEY = "allister.admin.products.view";
type View = "grid" | "list";

/* Preferencia grilla / lista en localStorage, sin parpadeo de hidratación (servidor = grilla). */
const viewListeners = new Set<() => void>();
const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
};
function setView(v: View) {
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* sin storage: solo esta vista */ }
  viewListeners.forEach((l) => l());
}
const useView = () => useSyncExternalStore((l) => { viewListeners.add(l); return () => viewListeners.delete(l); }, readView, () => "grid" as View);

function StockPill({ stock }: { stock: number }) {
  if (stock <= 0) return <span className="apill apill--bad">Agotado</span>;
  if (stock <= 3) return <span className="apill apill--warn">Quedan {stock}</span>;
  return <span className="apill apill--ok">En stock · {stock}</span>;
}

function Status({ p }: { p: AdminProduct }) {
  return p.active ? (p.featured ? <Badge tone="accent">Destacado</Badge> : <Badge tone="ok">Visible</Badge>) : <Badge>Oculto</Badge>;
}

export function AdminProducts({ items, collections, emptyText }: { items: AdminProduct[]; collections: CollectionView[]; emptyText: string }) {
  const view = useView();
  const colName = new Map(collections.map((c) => [c.id, c.name]));
  return (
    <div className="aprods">
      <div className="aprods__toggle" role="radiogroup" aria-label="Vista">
        <button type="button" role="radio" aria-checked={view === "grid"} className={`chip chip--sm ${view === "grid" ? "is-on" : ""}`} onClick={() => setView("grid")}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="11" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="3" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="11" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>Tarjetas
        </button>
        <button type="button" role="radio" aria-checked={view === "list"} className={`chip chip--sm ${view === "list" ? "is-on" : ""}`} onClick={() => setView("list")}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5h12M4 10h12M4 15h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>Lista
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
              <li key={p.id} className={`acardp ${p.active ? "" : "is-hidden"}`}>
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
          <thead><tr><th><span className="sr-only">Foto</span></th><th>Producto</th><th>SKU</th><th>Tipo</th><th className="num">Precio</th><th className="num">Stock</th><th>Estado</th></tr></thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id} className={p.stock <= 2 ? "is-low" : ""}>
                <td className="atable__img">{p.image_url ? <Image src={p.image_url} alt="" width={48} height={48} /> : <span className="atable__ph" aria-hidden="true" />}</td>
                <td><a href={`/admin/productos/${p.id}`} className="link-underline">{p.name}</a><br /><small>{[p.color_label, p.options[0]?.name].filter(Boolean).join(" · ")}</small></td>
                <td className="nowrap">{p.sku}</td><td>{KIND[p.kind] ?? p.kind}</td>
                <td className="num">{formatCLP(p.price_clp)}{p.compare_price_clp ? <><br /><s className="atable__was">{formatCLP(p.compare_price_clp)}</s></> : null}</td>
                <td className="num"><StockInline id={p.id} stock={p.stock} /></td>
                <td><Status p={p} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}
