"use client";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { adminSearch, type SearchHitAdmin } from "../search";
import { Icon, type IconName } from "./icons";
import s from "./shell.module.css";

type Entry = { id: string; group: string; title: string; sub?: string; href: string; icon: IconName; keywords?: string };

/** Atajos fijos: páginas y acciones frecuentes (como el buscador de Shopify). */
const STATIC: Entry[] = [
  { id: "a-new-product", group: "Acciones", title: "Nuevo producto", href: "/admin/productos/nuevo", icon: "plus", keywords: "crear agregar" },
  { id: "a-new-discount", group: "Acciones", title: "Crear descuento", href: "/admin/descuentos", icon: "plus", keywords: "codigo cupon promocion" },
  { id: "a-new-collection", group: "Acciones", title: "Nueva colección", href: "/admin/colecciones/nueva", icon: "plus", keywords: "crear" },
  { id: "a-import", group: "Acciones", title: "Importar productos", href: "/admin/productos/importar", icon: "products", keywords: "excel csv planilla" },
  { id: "a-customize", group: "Acciones", title: "Personalizar tienda", href: "/admin/contenido/editor", icon: "store", keywords: "tema editor portada" },
  { id: "p-home", group: "Páginas", title: "Inicio", href: "/admin", icon: "home", keywords: "resumen dashboard" },
  { id: "p-orders", group: "Páginas", title: "Pedidos", href: "/admin/pedidos", icon: "orders", keywords: "ventas" },
  { id: "p-unfulfilled", group: "Páginas", title: "Pedidos sin preparar", href: "/admin/pedidos?vista=sin-preparar", icon: "truck", keywords: "despacho enviar" },
  { id: "p-payments", group: "Páginas", title: "Pagos", href: "/admin/pagos", icon: "card", keywords: "flow cobros reembolsos" },
  { id: "p-products", group: "Páginas", title: "Productos", href: "/admin/productos", icon: "products", keywords: "catalogo lentes" },
  { id: "p-collections", group: "Páginas", title: "Colecciones", href: "/admin/colecciones", icon: "box" },
  { id: "p-inventory", group: "Páginas", title: "Inventario", href: "/admin/productos/inventario", icon: "box", keywords: "stock" },
  { id: "p-customers", group: "Páginas", title: "Clientes", href: "/admin/clientes", icon: "customers" },
  { id: "p-analytics", group: "Páginas", title: "Informes y estadísticas", href: "/admin/analiticas", icon: "analytics", keywords: "reportes ventas" },
  { id: "p-discounts", group: "Páginas", title: "Descuentos", href: "/admin/descuentos", icon: "discounts" },
  { id: "p-marketing", group: "Páginas", title: "Marketing · Canales", href: "/admin/canales", icon: "marketing", keywords: "meta tiktok pixel" },
  { id: "p-mail", group: "Páginas", title: "Correo", href: "/admin/correo", icon: "mail", keywords: "gmail plantillas" },
  { id: "p-prefs", group: "Páginas", title: "Detalles de la tienda", href: "/admin/configuracion/tienda", icon: "store", keywords: "seo marca contacto faq menu" },
  { id: "p-settings", group: "Páginas", title: "Configuración", href: "/admin/configuracion", icon: "settings", keywords: "despacho envio whatsapp" },
];

const ICON_FOR: Record<SearchHitAdmin["group"], IconName> = { Pedidos: "orders", Productos: "products", Clientes: "customers" };
const norm = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHitAdmin[]>([]);
  const [searched, setSearched] = useState("");
  const [active, setActive] = useState(0);
  const [loading, startSearch] = useTransition();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      inputRef.current?.select();
    } else if (!open && d.open) d.close();
  }, [open]);

  // Búsqueda remota con pausa corta; las páginas/acciones se filtran al tiro.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 && !/^#?\d+$/.test(term)) return;
    const t = setTimeout(() => startSearch(async () => {
      try {
        const r = await adminSearch(term);
        setHits(r);
        setSearched(term);
      } catch {
        setHits([]);
        setSearched(term);
      }
    }), 160);
    return () => clearTimeout(t);
  }, [q]);

  const entries = useMemo<Entry[]>(() => {
    const term = norm(q.trim());
    const statics = STATIC.filter((e) => !term || norm(`${e.title} ${e.keywords ?? ""}`).includes(term));
    const remote = q.trim() && searched === q.trim()
      ? hits.map((h): Entry => ({ id: `${h.group}-${h.id}`, group: h.group, title: h.title, sub: h.sub, href: h.href, icon: ICON_FOR[h.group] }))
      : [];
    return term ? [...remote, ...statics.slice(0, 6)] : statics;
  }, [q, hits, searched]);

  const safeActive = Math.min(active, Math.max(0, entries.length - 1));
  const go = (e: Entry | undefined) => {
    if (!e) return;
    onClose();
    router.push(e.href);
  };

  function onKey(ev: React.KeyboardEvent) {
    if (ev.key === "ArrowDown") { ev.preventDefault(); setActive((safeActive + 1) % Math.max(1, entries.length)); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); setActive((safeActive - 1 + entries.length) % Math.max(1, entries.length)); }
    else if (ev.key === "Enter") { ev.preventDefault(); go(entries[safeActive]); }
  }

  useEffect(() => {
    document.getElementById(`${listId}-${safeActive}`)?.scrollIntoView({ block: "nearest" });
  }, [safeActive, listId]);

  const term = q.trim();
  const waiting = term.length >= 2 && (loading || searched !== term);
  return (
    <dialog ref={ref} className={s.palette} aria-label="Buscar en el panel" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={s.paletteBox}>
        <div className={s.paletteInput}>
          <Icon name="search" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => { setQ(e.target.value); setActive(0); }}
            onKeyDown={onKey}
            placeholder="Buscar pedidos, productos, clientes o páginas"
            aria-label="Buscar"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={entries.length ? `${listId}-${safeActive}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          {waiting ? <span className={s.paletteSpin} aria-hidden="true" /> : null}
          <kbd className={s.kbd}>Esc</kbd>
        </div>
        <ul id={listId} role="listbox" aria-label="Resultados" className={s.paletteList}>
          {entries.map((e, i) => {
            const header = i === 0 || entries[i - 1].group !== e.group ? e.group : null;
            return (
              <li key={e.id} role="presentation">
                {header ? <p className={s.paletteGroup} role="presentation">{header}</p> : null}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === safeActive}
                  className={s.paletteItem}
                  onMouseMove={() => { if (i !== safeActive) setActive(i); }}
                  onClick={() => go(e)}
                >
                  <span className={s.paletteIcon}><Icon name={e.icon} /></span>
                  <span className={s.paletteText}><strong>{e.title}</strong>{e.sub ? <small>{e.sub}</small> : null}</span>
                  <Icon name="arrow-right" className={s.paletteGo} />
                </div>
              </li>
            );
          })}
          {entries.length === 0 && !waiting ? <li className={s.paletteEmpty}>Sin resultados para “{term}”. Prueba con un N° de pedido, un correo o un SKU.</li> : null}
        </ul>
        <p className={s.paletteHint}><span><kbd className={s.kbd}>↑</kbd><kbd className={s.kbd}>↓</kbd> moverse</span><span><kbd className={s.kbd}>Enter</kbd> abrir</span></p>
      </div>
    </dialog>
  );
}
