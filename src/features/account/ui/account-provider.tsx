"use client";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AccountSummary } from "../schemas";

type Status = "loading" | "ready";
type AccountCtx = {
  status: Status;
  user: AccountSummary["user"];
  favorites: ReadonlySet<string>;
  /** Cambio optimista del corazón; el llamador revierte si la acción falla. */
  markFavorite: (productId: string, liked: boolean) => void;
  /** Sincroniza con lo que ya sabe el servidor (páginas de /cuenta). */
  hydrate: (summary: AccountSummary) => void;
  clear: () => void;
  notice: string | null;
  notify: (msg: string | null) => void;
};

const Ctx = createContext<AccountCtx | null>(null);

/**
 * Sesión del cliente para el header y los corazones. Se pide una vez por carga a
 * /api/cuenta/resumen (el rol sale del servidor): así las páginas del catálogo siguen siendo estáticas.
 */
export function AccountProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<AccountSummary["user"]>(null);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);
  // Sube con cada cambio local o sincronización: una respuesta pedida antes queda obsoleta y se descarta.
  const version = useRef(0);
  const pathname = usePathname();
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hydrate = useCallback((s: AccountSummary) => {
    version.current += 1;
    setUser(s.user);
    setFavorites(new Set(s.favorites));
    setStatus("ready");
  }, []);

  // Se vuelve a pedir al cambiar de ruta: entrar/salir con una server action navega sin recargar la página.
  useEffect(() => {
    const ctrl = new AbortController();
    const started = version.current;
    fetch("/api/cuenta/resumen", { credentials: "same-origin", cache: "no-store", signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<AccountSummary>) : null))
      .then((s) => {
        if (version.current !== started) return;
        if (s) hydrate(s);
        else setStatus("ready");
      })
      .catch(() => { if (!ctrl.signal.aborted) setStatus("ready"); });
    return () => ctrl.abort();
  }, [hydrate, pathname]);

  const markFavorite = useCallback((productId: string, liked: boolean) => {
    version.current += 1;
    setFavorites((prev) => {
      const next = new Set(prev);
      if (liked) next.add(productId);
      else next.delete(productId);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    version.current += 1;
    setUser(null);
    setFavorites(new Set());
  }, []);

  const notify = useCallback((msg: string | null) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(msg);
    if (msg) noticeTimer.current = setTimeout(() => setNotice(null), 4000);
  }, []);

  const value = useMemo<AccountCtx>(() => ({ status, user, favorites, markFavorite, hydrate, clear, notice, notify }), [status, user, favorites, markFavorite, hydrate, clear, notice, notify]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className={`fav-notice ${notice ? "is-on" : ""}`} role="status" aria-live="polite">{notice}</div>
    </Ctx.Provider>
  );
}

export function useAccount(): AccountCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAccount fuera de <AccountProvider>");
  return ctx;
}

/** Páginas dinámicas de /cuenta: empujan al header lo que el servidor ya leyó (tras entrar o salir). */
export function AccountSync({ summary }: { summary: AccountSummary }) {
  const { hydrate } = useAccount();
  useEffect(() => { hydrate(summary); }, [hydrate, summary]);
  return null;
}

/** Conteo vivo de "Me gusta" (refleja los cambios optimistas); antes de cargar usa el del servidor. */
export function FavoriteCount({ initial, className }: { initial: number; className?: string }) {
  const { status, favorites } = useAccount();
  return <span className={className}>{status === "ready" ? favorites.size : initial}</span>;
}
