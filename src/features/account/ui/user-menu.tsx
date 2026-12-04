"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { signOutCustomer } from "@/features/auth/customer-actions";
import { initials } from "../schemas";
import { useAccount } from "./account-provider";

const UserIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M4.5 20c.8-3.4 3.5-5.2 7.5-5.2s6.7 1.8 7.5 5.2" /></svg>
);
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const I = {
  profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c.9-3.3 3.6-5 7-5s6.1 1.7 7 5",
  orders: "M5 8h14l-1 12H6L5 8Zm4 0V6a3 3 0 0 1 6 0v2",
  heart: "M12 20.2s-7.6-4.6-8.9-9.6C2.4 7.7 4.2 4.8 7.3 4.8c2 0 3.5 1.1 4.7 2.9 1.2-1.8 2.7-2.9 4.7-2.9 3.1 0 4.9 2.9 4.2 5.8-1.3 5-8.9 9.6-8.9 9.6Z",
  admin: "M4 5h16v10H4zM8 19h8M12 15v4",
  out: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10",
  in: "M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M14 16l4-4-4-4M18 12H8",
  plus: "M12 5v14M5 12h14",
};

/**
 * Menú de usuario del header (patrón disclosure: botón + panel de enlaces).
 * Esc y clic fuera cierran; al abrir el foco va al primer enlace y al cerrar con Esc vuelve al botón.
 */
export function UserMenu() {
  const { status, user, favorites, clear } = useAccount();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const panelId = `umenu-${id}`;

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) btnRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(true); } };
    const onPointer = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) close(false); };
    const onScroll = () => close(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("scroll", onScroll, { passive: true, once: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("scroll", onScroll);
    };
  }, [open, close]);

  // Tab fuera del panel lo cierra (sin robar el foco).
  const onBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (open && !rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
  };

  // Ruta actual para volver tras entrar; se lee al abrir (no en el render: evita desajuste de hidratación).
  const [here, setHere] = useState("");
  const nextParam = here && !here.startsWith("/cuenta") ? `&next=${encodeURIComponent(here)}` : "";

  const n = favorites.size;
  const label = user ? `Tu cuenta: ${user.name || user.email}` : "Cuenta: entrar o crear cuenta";

  return (
    <div className="umenu" ref={rootRef} onBlur={onBlur}>
      <button
        ref={btnRef}
        type="button"
        className={`nav__icon umenu__btn ${user ? "is-auth" : ""}`}
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        aria-busy={status === "loading" || undefined}
        onClick={() => { setHere(window.location.pathname + window.location.search); setOpen((v) => !v); }}
      >
        {user ? <span className="umenu__avatar" aria-hidden="true">{initials(user.name, user.email)}</span> : <UserIcon />}
      </button>

      <div id={panelId} ref={panelRef} className={`umenu__panel ${open ? "is-open" : ""}`} hidden={!open}>
        {user ? (
          <>
            <div className="umenu__head">
              <span className="umenu__avatar umenu__avatar--lg" aria-hidden="true">{initials(user.name, user.email)}</span>
              <div>
                <p className="umenu__name">{user.name || "Tu cuenta"}</p>
                <p className="umenu__email">{user.email}</p>
              </div>
            </div>
            <nav aria-label="Tu cuenta">
              <ul className="umenu__list">
                <li><a href="/cuenta" onClick={() => setOpen(false)}><Icon d={I.profile} />Mi perfil</a></li>
                <li><a href="/cuenta/compras" onClick={() => setOpen(false)}><Icon d={I.orders} />Mis compras</a></li>
                <li>
                  <a href="/cuenta/me-gusta" onClick={() => setOpen(false)}>
                    <Icon d={I.heart} />Me gusta
                    {n > 0 ? <span className="umenu__count" aria-label={`${n} guardados`}>{n}</span> : null}
                  </a>
                </li>
                {user.isAdmin ? (
                  <li className="umenu__admin"><a href="/admin" onClick={() => setOpen(false)}><Icon d={I.admin} />Panel de administrador</a></li>
                ) : null}
              </ul>
            </nav>
            <form action={signOutCustomer} onSubmit={() => { setOpen(false); clear(); }} className="umenu__foot">
              <button type="submit"><Icon d={I.out} />Cerrar sesión</button>
            </form>
          </>
        ) : (
          <>
            <div className="umenu__intro">
              <p className="umenu__name">{status === "loading" ? "Tu cuenta" : "Tu cuenta Allister"}</p>
              <p className="umenu__email">Sigue tus compras y guarda tus anteojos favoritos.</p>
            </div>
            <ul className="umenu__list">
              <li><a href={`/cuenta?modo=entrar${nextParam}`} onClick={() => setOpen(false)}><Icon d={I.in} />Entrar</a></li>
              <li><a href={`/cuenta?modo=registro${nextParam}`} onClick={() => setOpen(false)}><Icon d={I.plus} />Crear cuenta</a></li>
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
