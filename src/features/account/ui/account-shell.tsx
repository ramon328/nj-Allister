import type { ReactNode } from "react";
import { CustomerAuth } from "@/features/auth/ui/customer-auth";
import { SignOutButton } from "@/features/auth/ui/sign-out";
import type { SessionProfile } from "@/lib/auth/session";
import { firstName, initials, type AccountSummary } from "../schemas";
import { AccountSync, FavoriteCount } from "./account-provider";

type Tab = "perfil" | "compras" | "me-gusta";
const TABS: { id: Tab; href: string; label: string }[] = [
  { id: "perfil", href: "/cuenta", label: "Mi perfil" },
  { id: "compras", href: "/cuenta/compras", label: "Mis compras" },
  { id: "me-gusta", href: "/cuenta/me-gusta", label: "Me gusta" },
];

const LOGGED_OUT: AccountSummary = { user: null, favorites: [] };

/** Sin sesión: el acceso de siempre, volviendo a la página pedida tras entrar. */
export function AccountLogin({ next, error, signup }: { next?: string; error?: string; signup?: boolean }) {
  return (
    <>
      <AccountSync summary={LOGGED_OUT} />
      <CustomerAuth next={next} error={error} initialTab={signup ? "signup" : "login"} />
    </>
  );
}
/** Marco común de "Mi cuenta": saludo, subnavegación y contenido. */
export function AccountShell({ profile, summary, active, counts, children }: {
  profile: SessionProfile;
  summary: AccountSummary;
  active: Tab;
  counts: Partial<Record<Tab, number>>;
  children: ReactNode;
}) {
  const name = firstName(profile.full_name);
  return (
    <main id="contenido" className="page page--inner acct">
      <AccountSync summary={summary} />
      <section className="section section--top acct__section">
        <div className="container acct__container">
          <header className="acct__head">
            <span className="acct__avatar" aria-hidden="true">{initials(profile.full_name, profile.email)}</span>
            <div className="acct__who">
              <h1 className="h2 acct__title">{name ? <>Hola, <em>{name}</em></> : "Tu cuenta"}</h1>
              <p className="muted acct__email">{profile.email}</p>
            </div>
            <div className="acct__signout"><SignOutButton /></div>
          </header>

          <nav className="acct__tabs" aria-label="Secciones de tu cuenta">
            {TABS.map((t) => (
              <a key={t.id} href={t.href} className="acct__tab" aria-current={t.id === active ? "page" : undefined}>
                {t.label}
                {t.id === "me-gusta" ? <FavoriteCount initial={summary.favorites.length} className="acct__tab-n" /> : typeof counts[t.id] === "number" ? <span className="acct__tab-n">{counts[t.id]}</span> : null}
              </a>
            ))}
          </nav>

          <div className="acct__body">{children}</div>
        </div>
      </section>
    </main>
  );
}
