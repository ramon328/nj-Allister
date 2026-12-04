import Link from "next/link";
import type { Metadata } from "next";
import { getAuthUser, getSessionProfile, isStaff } from "@/lib/auth/session";
import { safeNext } from "@/lib/auth/tokens";
import { countMyOrders, getFavoriteIds, getProfilePhone } from "@/features/account/queries";
import { AccountLogin, AccountShell } from "@/features/account/ui/account-shell";
import { FavoriteCount } from "@/features/account/ui/account-provider";
import { PasswordForm, ProfileForm } from "@/features/account/ui/profile-forms";
import { ArrowIcon } from "@/components/ui";

export const metadata: Metadata = { title: "Mi cuenta", robots: { index: false } };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function CuentaPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const profile = await getSessionProfile();
  if (!profile || profile.disabled) {
    const next = safeNext(one(sp.next), "/cuenta");
    return <AccountLogin next={next === "/cuenta" ? undefined : next} error={one(sp.error) || undefined} signup={one(sp.modo) === "registro"} />;
  }

  const [favorites, orders, phone, user] = await Promise.all([getFavoriteIds(profile.id), countMyOrders(profile.id), getProfilePhone(profile.id), getAuthUser()]);
  const admin = isStaff(profile);
  const summary = { user: { name: profile.full_name, email: profile.email, isAdmin: admin }, favorites };
  const hasPassword = (user?.identities ?? []).some((i) => i.provider === "email");

  return (
    <AccountShell profile={profile} summary={summary} active="perfil" counts={{ compras: orders }}>
      <div className="acct-profile">
        <div className="acct-profile__main">
          <section className="acct-panel" aria-labelledby="datos-title">
            <h2 className="h4" id="datos-title">Tus datos</h2>
            <p className="muted">Los usamos para tus pedidos y para contactarte si hay algo con tu envío.</p>
            <ProfileForm fullName={profile.full_name ?? ""} phone={phone ?? ""} email={profile.email} />
          </section>

          <section className="acct-panel" aria-labelledby="clave-title">
            <h2 className="h4" id="clave-title">Contraseña</h2>
            <PasswordForm hasPassword={hasPassword} email={profile.email} />
          </section>
        </div>

        <aside className="acct-profile__side" aria-label="Accesos rápidos">
          <ul className="acct-links">
            <li>
              <a href="/cuenta/compras" className="acct-link">
                <strong className="acct-link__n">{orders}</strong>
                <span className="acct-link__label">{orders === 1 ? "Compra" : "Compras"}<small>Estado, pago y seguimiento</small></span>
                <ArrowIcon />
              </a>
            </li>
            <li>
              <a href="/cuenta/me-gusta" className="acct-link">
                <FavoriteCount initial={favorites.length} className="acct-link__n" />
                <span className="acct-link__label">Me gusta<small>Los anteojos que guardaste</small></span>
                <ArrowIcon />
              </a>
            </li>
            {admin ? (
              <li>
                <a href="/admin" className="acct-link acct-link--admin">
                  <span className="acct-link__n" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v10H4zM8 19h8M12 15v4" /></svg>
                  </span>
                  <span className="acct-link__label">Panel de administrador<small>Pedidos, productos y ajustes</small></span>
                  <ArrowIcon />
                </a>
              </li>
            ) : null}
          </ul>
          <p className="muted acct-profile__help">
            ¿Compraste sin cuenta? <Link href="/pedido" className="link-underline">Sigue un pedido con su número.</Link>
          </p>
          <a href="/coleccion" className="link-underline">Seguir comprando</a>
        </aside>
      </div>
    </AccountShell>
  );
}
