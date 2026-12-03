"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "@/features/auth/actions";
import type { AppRole } from "@/lib/supabase/database.types";
import { Icon } from "./icons";
import { NAV, NAV_CHANNELS, NAV_FOOT, NAV_SETTINGS, currentLeaf, isSettingsPath, type NavItem, type NavLeaf } from "./nav-config";
import { CommandPalette } from "./command-palette";
import { Toaster } from "./toast";
import s from "./shell.module.css";

const ROLE_LABEL: Record<AppRole, string> = { superadmin: "Superadmin", admin: "Administrador", customer: "Cliente" };

export type ShellCounts = { toFulfil: number; unpaid: number; alerts: number };

/**
 * Marco del panel igual al de Shopify: barra lateral negra (logo, buscador ⌘K, menú, canales de ventas,
 * configuración y tienda/usuario abajo) y el contenido en un panel blanco redondeado.
 * En móvil queda una barra fina con el menú como cajón.
 */
export function AdminShell({ role, email, counts, children }: { role: AppRole; email: string; counts: ShellCounts; children: ReactNode }) {
  const path = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    // Navegar cierra el cajón móvil.
    setLastPath(path);
    setDrawer(false);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      } else if (e.key === "Escape") setDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    document.body.classList.toggle("is-locked", drawer);
    return () => document.body.classList.remove("is-locked");
  }, [drawer]);

  return (
    <div className={`admin ${s.shell}`}>
      <header className={s.top}>
        <button type="button" className={s.iconBtn} onClick={() => setDrawer(true)} aria-label="Abrir menú" aria-expanded={drawer} aria-controls="admin-sidebar">
          <Icon name="menu" />
        </button>
        <Link href="/admin" className={s.brand} aria-label="Allister Eyewear · Inicio del panel">
          <img src="/assets/web/logo.png" alt="" width={104} height={40} />
        </Link>
        <span className={s.topEnd}>
          <button type="button" className={s.iconBtn} onClick={() => setPalette(true)} aria-label="Buscar">
            <Icon name="search" />
          </button>
          <Bell counts={counts} />
        </span>
      </header>

      <div className={`${s.scrim} ${drawer ? s.scrimOn : ""}`} onClick={() => setDrawer(false)} aria-hidden="true" />
      <aside id="admin-sidebar" className={`${s.side} ${drawer ? s.sideOpen : ""}`}>
        <div className={s.sideHead}>
          <Link href="/admin" className={s.brand} aria-label="Allister Eyewear · Inicio del panel">
            <img src="/assets/web/logo.png" alt="" width={104} height={40} />
          </Link>
          <a href="/" target="_blank" rel="noopener" className={s.iconBtn} aria-label="Ver tienda (se abre en otra pestaña)" title="Ver tienda">
            <Icon name="external" />
          </a>
          <button type="button" className={`${s.iconBtn} ${s.closeBtn}`} onClick={() => setDrawer(false)} aria-label="Cerrar menú"><Icon name="close" /></button>
        </div>
        <button type="button" className={s.searchBtn} onClick={() => setPalette(true)} aria-label="Buscar (Ctrl o ⌘ + K)" aria-keyshortcuts="Control+K Meta+K">
          <Icon name="search" />
          <span className={s.searchLabel}>Buscar</span>
          <kbd className={s.kbdTop}>⌘K</kbd>
        </button>
        {isSettingsPath(path) ? (
          <nav aria-label="Administración" className={s.nav}>
            <a href="/admin" className={s.settingsBack}>
              <Icon name="arrow-left" />
              <span>Volver al panel</span>
            </a>
            <p className={s.settingsTitle}>Configuración</p>
            <ul>
              {NAV_SETTINGS.map((item) => <NavEntry key={item.label} item={item} path={path} counts={counts} />)}
            </ul>
          </nav>
        ) : (
        <nav aria-label="Administración" className={s.nav}>
          <ul>
            {NAV.map((item) => <NavEntry key={item.label} item={item} path={path} counts={counts} />)}
          </ul>
          <p className={s.group}>Canales de ventas</p>
          <ul>
            {NAV_CHANNELS.map((item) => <NavEntry key={item.label} item={item} path={path} counts={counts} />)}
          </ul>
          <ul className={s.navFoot}>
            <NavEntry item={NAV_FOOT} path={path} counts={counts} />
          </ul>
        </nav>
        )}
        <div className={s.account}>
          <UserMenu email={email} role={role} />
          <Bell counts={counts} />
        </div>
      </aside>

      <main className={`admin__main ${s.main}`} id="admin-main">
        <div className={s.content}>{children}</div>
      </main>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <Toaster />
    </div>
  );
}

function Bell({ counts }: { counts: ShellCounts }) {
  const attention = counts.toFulfil + counts.alerts;
  return (
    <Link href="/admin/pedidos?vista=sin-preparar" className={s.iconBtn} aria-label={attention ? `${attention} ${attention === 1 ? "pedido necesita" : "pedidos necesitan"} atención` : "Sin pedidos pendientes"} title={attention ? `${counts.toFulfil} por preparar${counts.alerts ? ` · ${counts.alerts} con alertas` : ""}` : "Todo al día"}>
      <Icon name="bell" />
      {attention ? <span className={s.dot} aria-hidden="true" /> : null}
    </Link>
  );
}

function NavEntry({ item, path, counts }: { item: NavItem; path: string; counts: ShellCounts }) {
  const current = currentLeaf(path);
  const inSection = current === item || Boolean(item.children?.includes(current as NavLeaf));
  const [manual, setManual] = useState<boolean | null>(null);
  const expanded = manual ?? inSection;
  const badge = item.badge ? counts[item.badge] : 0;
  const subId = `nav-sub-${item.label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <li className={`${s.item} ${inSection ? s.inSection : ""}`}>
      <div className={s.row}>
        <a href={item.href} className={`${s.link} ${current === item ? s.on : ""}`} aria-current={current === item ? "page" : undefined}>
          <Icon name={item.icon} />
          <span>{item.label}</span>
        </a>
        {badge ? <span className={s.badge}><span aria-hidden="true">{badge}</span><span className="sr-only">{`${badge} por preparar`}</span></span> : null}
        {item.children ? (
          <button type="button" className={`${s.toggle} ${expanded ? s.toggleOpen : ""}`} onClick={() => setManual(!expanded)} aria-expanded={expanded} aria-controls={subId} aria-label={`Subsecciones de ${item.label}`}>
            <Icon name="chevron" />
          </button>
        ) : null}
      </div>
      {item.children && expanded ? (
        <ul id={subId} className={s.sub}>
          {item.children.map((c) => (
            <li key={c.label}>
              <a href={c.href} className={`${s.subLink} ${current === c ? s.on : ""}`} aria-current={current === c ? "page" : undefined}>{c.label}</a>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function UserMenu({ email, role }: { email: string; role: AppRole }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className={s.user} ref={ref}>
      <button type="button" className={s.userBtn} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu" aria-label={`Cuenta: ${email}`}>
        <span className={s.avatar} aria-hidden="true">AE</span>
        <span className={s.userName}>Allister Eyewear</span>
      </button>
      {open ? (
        <div className={s.userMenu} role="menu" aria-label="Cuenta">
          <p className={s.userWho}><strong>{email}</strong><small>{ROLE_LABEL[role] ?? role}</small></p>
          <a role="menuitem" href="/" target="_blank" rel="noopener" className={s.menuItem}><Icon name="external" />Ver tienda</a>
          <a role="menuitem" href="/admin/configuracion" className={s.menuItem}><Icon name="settings" />Configuración</a>
          <form action={signOut}><button role="menuitem" type="submit" className={s.menuItem}><Icon name="logout" />Salir</button></form>
        </div>
      ) : null}
    </div>
  );
}
