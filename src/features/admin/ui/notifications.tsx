"use client";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { AdminNotification, NotificationKind } from "../notifications";
import { refreshAdminNotifications } from "../notifications-actions";
import { Icon, type IconName } from "./icons";
import s from "./shell.module.css";

/* Campana del panel con la bandeja de avisos. Lo "leído" es la fecha del último vistazo en este navegador. */

const SEEN_KEY = "allister.admin.avisos-vistos";
const POLL_MS = 60_000;
const ICON: Record<NotificationKind, IconName> = { order: "orders", paid: "card", alert: "spark", cancelled: "close", stock: "box" };

const seenListeners = new Set<() => void>();
function subscribeSeen(cb: () => void) {
  seenListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    seenListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
const readSeen = () => {
  try {
    return localStorage.getItem(SEEN_KEY) ?? "";
  } catch {
    return "";
  }
};
function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, new Date().toISOString());
  } catch {
    /* modo privado: no se recuerda */
  }
  seenListeners.forEach((l) => l());
}

const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
function ago(iso: string, now: number): string {
  const min = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "Ahora";
  if (min < 60) return rtf.format(-min, "minute");
  const h = Math.round(min / 60);
  if (h < 24) return rtf.format(-h, "hour");
  return rtf.format(-Math.round(h / 24), "day");
}

export function NotificationBell({ initial, placement }: { initial: AdminNotification[]; placement: "up" | "down" }) {
  const [items, setItems] = useState(initial);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();
  // En el servidor no se sabe qué se vio: null = sin contador (evita diferencias al hidratar).
  const seen = useSyncExternalStore(subscribeSeen, readSeen, () => null);

  const refresh = useCallback(async () => {
    try {
      setItems(await refreshAdminNotifications());
    } catch {
      /* sin red: se mantiene la lista anterior */
    }
  }, []);

  // Cada minuto, solo con la pestaña visible.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  });

  function toggle() {
    if (open) return close();
    setNow(Date.now());
    setOpen(true);
    void refresh();
  }
  // Al cerrar la bandeja, lo que se mostró queda como visto (como Shopify).
  function close() {
    setOpen(false);
    markSeen();
  }

  const isNew = (n: AdminNotification) => n.kind === "stock" || (seen !== null && n.at !== null && n.at > seen);
  const unread = seen === null ? 0 : items.filter((n) => n.at !== null && n.at > seen).length;
  const label = unread ? `Avisos: ${unread} ${unread === 1 ? "nuevo" : "nuevos"}` : "Avisos";

  return (
    <div className={s.bell} ref={ref}>
      <button type="button" className={s.iconBtn} onClick={toggle} aria-expanded={open} aria-controls={open ? panelId : undefined} aria-label={label} title={label}>
        <Icon name="bell" />
        {unread ? <span className={s.bellCount} aria-hidden="true">{unread > 9 ? "9+" : unread}</span> : null}
      </button>
      {open ? (
        <div id={panelId} className={`${s.inbox} ${placement === "up" ? s.inboxUp : s.inboxDown}`} role="dialog" aria-label="Avisos">
          <div className={s.inboxHead}>
            <strong>Avisos</strong>
            {unread ? (
              <button type="button" className={s.inboxMark} onClick={markSeen}>
                Marcar todo como leído
              </button>
            ) : null}
          </div>
          {items.length ? (
            <ul className={s.inboxList}>
              {items.map((n) => (
                <li key={n.id}>
                  <Link href={n.href} className={`${s.inboxItem} ${isNew(n) ? s.inboxNew : ""} ${n.kind === "alert" || n.kind === "stock" ? s.inboxWarn : ""}`} onClick={close}>
                    <span className={s.inboxIcon} aria-hidden="true">
                      <Icon name={ICON[n.kind]} />
                    </span>
                    <span className={s.inboxText}>
                      <span className={s.inboxTitle}>{n.title}</span>
                      <span className={s.inboxDetail}>{n.detail}</span>
                    </span>
                    {n.at && now ? <time className={s.inboxTime} dateTime={n.at}>{ago(n.at, now)}</time> : null}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.inboxEmpty}>
              <Icon name="check" />
              Todo al día. Aquí verás los pedidos nuevos, pagos y alertas.
            </p>
          )}
          <Link href="/admin/pedidos" className={s.inboxFoot} onClick={close}>
            Ver todos los pedidos
          </Link>
        </div>
      ) : null}
    </div>
  );
}
