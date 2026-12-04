"use client";
import { useTransition } from "react";
import { cn } from "@/lib/format";
import { setFavorite } from "../actions";
import { useAccount } from "./account-provider";

const loginUrl = () => `/cuenta?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;

/** Corazón "Me gusta": optimista, revierte si falla; sin sesión lleva a entrar y vuelve aquí. */
export function FavoriteButton({ productId, productName, variant = "card", initialLiked = false, className }: {
  productId: string;
  productName: string;
  variant?: "card" | "inline";
  /** Estado conocido en el servidor (p. ej. en /cuenta/me-gusta) para pintar el corazón lleno desde el HTML. */
  initialLiked?: boolean;
  className?: string;
}) {
  const { status, user, favorites, markFavorite, notify } = useAccount();
  const [pending, start] = useTransition();
  const liked = status === "loading" ? initialLiked : favorites.has(productId);

  function toggle() {
    if (status === "ready" && !user) {
      window.location.assign(loginUrl());
      return;
    }
    const next = !liked;
    markFavorite(productId, next);
    notify(null);
    start(async () => {
      const res = await setFavorite(productId, next).catch(() => ({ ok: false as const, reason: "error" as const }));
      if (res.ok) return;
      markFavorite(productId, !next);
      if (res.reason === "auth") window.location.assign(loginUrl());
      else notify("No pudimos guardar tu Me gusta. Intenta de nuevo.");
    });
  }

  const label = liked ? "Quitar de Me gusta" : "Agregar a Me gusta";
  return (
    <button
      type="button"
      className={cn("fav", `fav--${variant}`, liked && "is-on", className)}
      aria-pressed={liked}
      aria-label={variant === "card" ? `${label}: ${productName}` : label}
      title={label}
      onClick={toggle}
      data-pending={pending || undefined}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M12 20.2s-7.6-4.6-8.9-9.6C2.4 7.7 4.2 4.8 7.3 4.8c2 0 3.5 1.1 4.7 2.9 1.2-1.8 2.7-2.9 4.7-2.9 3.1 0 4.9 2.9 4.2 5.8-1.3 5-8.9 9.6-8.9 9.6Z" />
      </svg>
    </button>
  );
}
