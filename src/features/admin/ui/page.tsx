/* Piezas de página del panel (patrones de Shopify): cabecera, tarjetas, pestañas, vacíos, paginación y esqueletos. */
import type { ReactNode } from "react";
import Link from "next/link";
import { Icon, type IconName } from "./icons";
import { NAV, NAV_CHANNELS, NAV_FOOT } from "./nav-config";
import s from "./page.module.css";

export const btn = { primary: s.btnPrimary, secondary: s.btnSecondary, plain: s.btnPlain, danger: s.btnDanger } as const;
export const filterCls = { form: s.filterForm, search: s.filterSearch, select: s.filterSelect } as const;

export type MoreAction = { label: string; href: string; icon?: IconName; external?: boolean };

/** Ícono de la sección según el menú (Pedidos, Productos…), como en la cabecera de Shopify. */
function sectionIcon(label: string): IconName | undefined {
  return [...NAV, ...NAV_CHANNELS, NAV_FOOT].find((n) => n.label === label)?.icon;
}

/**
 * Cabecera de página igual a Shopify:
 * - Índices (sin `back`): fila compacta con ícono + título a la izquierda y acciones a la derecha.
 * - Detalles (con `back`): fila con ← y la ruta (Productos / nombre), y debajo el título grande con sus etiquetas.
 */
export function PageHeader({ title, back, meta, subtitle, primary, secondary, more, icon }: {
  title: ReactNode;
  back?: { href: string; label: string };
  meta?: ReactNode;
  subtitle?: ReactNode;
  primary?: ReactNode;
  secondary?: ReactNode;
  more?: MoreAction[];
  icon?: IconName;
}) {
  const ic = icon ?? sectionIcon(back ? back.label : typeof title === "string" ? title : "");
  const actions = primary || secondary || more?.length ? (
    <div className={s.actions}>
      {secondary}
      {more?.length ? <MoreActions items={more} /> : null}
      {primary}
    </div>
  ) : null;
  return (
    <header className={`${s.head} ${back ? s.headDetail : ""}`}>
      <div className={s.bar}>
        <div className={s.crumbs}>
          {back ? (
            <Link href={back.href} className={s.back} aria-label={`Volver a ${back.label}`} title={`Volver a ${back.label}`}>
              <Icon name="arrow-left" />
            </Link>
          ) : null}
          {ic ? <Icon name={ic} className={s.crumbIcon} /> : null}
          {back ? (
            <Link href={back.href} className={s.crumbLink}>{back.label}</Link>
          ) : (
            <div className={s.titleRow}>
              <h1 className={s.titleSm}>{title}</h1>
              {meta ? <div className={s.meta}>{meta}</div> : null}
            </div>
          )}
        </div>
        {actions}
      </div>
      {back ? (
        <div className={s.titleRow}>
          <h1 className={s.title}>{title}</h1>
          {meta ? <div className={s.meta}>{meta}</div> : null}
        </div>
      ) : null}
      {subtitle ? <p className={s.subtitle}>{subtitle}</p> : null}
    </header>
  );
}

/** "Más acciones": menú sin JS (details/summary), se cierra al elegir porque navega. */
export function MoreActions({ items, label = "Más acciones" }: { items: MoreAction[]; label?: string }) {
  return (
    <details className={s.more}>
      <summary className={s.btnSecondary}>{label}<Icon name="chevron" className={s.moreChevron} /></summary>
      <div className={s.moreMenu} role="menu">
        {items.map((a) => (
          <a key={a.label} role="menuitem" href={a.href} className={s.moreItem} {...(a.external ? { target: "_blank", rel: "noopener" } : {})}>
            {a.icon ? <Icon name={a.icon} /> : null}{a.label}
          </a>
        ))}
      </div>
    </details>
  );
}

export function Card({ title, actions, children, flush, id, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; id?: string; className?: string }) {
  return (
    <section className={`${s.card} ${flush ? s.cardFlush : ""} ${className ?? ""}`} id={id} aria-labelledby={id && title ? `${id}-h` : undefined}>
      {title || actions ? (
        <div className={s.cardHead}>
          {title ? <h2 className={s.cardTitle} id={id ? `${id}-h` : undefined}>{title}</h2> : null}
          {actions ? <div className={s.cardActions}>{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Detalle de dos columnas: principal + barra lateral de tarjetas. */
export function TwoCol({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <div className={s.two}>
      <div className={s.twoMain}>{main}</div>
      <aside className={s.twoSide}>{side}</aside>
    </div>
  );
}

export type Tab = { key: string; label: string; href: string; count?: number };
export function IndexTabs({ tabs, current, label }: { tabs: Tab[]; current: string; label: string }) {
  return (
    <nav className={s.tabs} aria-label={label}>
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} className={`${s.tab} ${t.key === current ? s.tabOn : ""}`} aria-current={t.key === current ? "page" : undefined}>
          {t.label}{t.count !== undefined ? <span className={s.tabCount}>{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** Contenedor de tabla índice (pestañas + filtros + tabla) en una sola tarjeta. */
export function IndexCard({ children }: { children: ReactNode }) {
  return <div className={s.index}>{children}</div>;
}
export function IndexToolbar({ children }: { children: ReactNode }) {
  return <div className={s.toolbar}>{children}</div>;
}

export function Pagination({ page, pages, href, total, noun }: { page: number; pages: number; href: (p: number) => string; total: number; noun: [string, string] }) {
  return (
    <nav className={s.pager} aria-label="Páginas">
      <span className={s.pagerInfo}>{total} {total === 1 ? noun[0] : noun[1]}{pages > 1 ? ` · página ${page} de ${pages}` : ""}</span>
      {pages > 1 ? (
        <span className={s.pagerBtns}>
          {page > 1 ? <Link href={href(page - 1)} className={s.pagerBtn} rel="prev" aria-label="Página anterior"><Icon name="arrow-left" /></Link> : <span className={`${s.pagerBtn} ${s.pagerOff}`} aria-hidden="true"><Icon name="arrow-left" /></span>}
          {page < pages ? <Link href={href(page + 1)} className={s.pagerBtn} rel="next" aria-label="Página siguiente"><Icon name="arrow-right" /></Link> : <span className={`${s.pagerBtn} ${s.pagerOff}`} aria-hidden="true"><Icon name="arrow-right" /></span>}
        </span>
      ) : null}
    </nav>
  );
}

/** Estado vacío con ilustración (unos anteojos de línea, la marca) y una acción clara. */
export function EmptyState({ title, children, action, compact }: { title: string; children?: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={`${s.empty} ${compact ? s.emptyCompact : ""}`}>
      <svg viewBox="0 0 160 80" className={s.emptyArt} aria-hidden="true">
        <ellipse cx="80" cy="70" rx="62" ry="5" fill="currentColor" opacity="0.07" />
        <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 30c0-6 4-9 12-9h22c8 0 11 4 11 10 0 13-7 24-22 24S22 44 22 30Z" />
          <path d="M138 30c0-6-4-9-12-9h-22c-8 0-11 4-11 10 0 13 7 24 22 24s23-11 23-25Z" />
          <path d="M67 29c4-3 22-3 26 0M22 27 10 22M138 27l12-5" />
        </g>
        <path d="M33 30c3-3 8-4 12-3" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      </svg>
      <h2 className={s.emptyTitle}>{title}</h2>
      {children ? <div className={s.emptyText}>{children}</div> : null}
      {action ? <div className={s.emptyAction}>{action}</div> : null}
    </div>
  );
}

export function Skeleton({ rows = 6, kpis = false }: { rows?: number; kpis?: boolean }) {
  return (
    <div className={s.skel} aria-busy="true" aria-label="Cargando">
      <div className={s.skelHead}><span className={s.sk} style={{ width: "12rem", height: "1.8rem" }} /><span className={s.sk} style={{ width: "8rem", height: "2.25rem" }} /></div>
      {kpis ? <div className={s.skelKpis}>{[0, 1, 2, 3].map((i) => <span key={i} className={s.sk} style={{ height: "6.5rem" }} />)}</div> : null}
      <div className={s.skelCard}>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className={s.skelRow}><span className={s.sk} style={{ width: "2.5rem" }} /><span className={s.sk} style={{ flex: 1 }} /><span className={s.sk} style={{ width: "5rem" }} /><span className={s.sk} style={{ width: "6rem" }} /></div>
        ))}
      </div>
    </div>
  );
}
