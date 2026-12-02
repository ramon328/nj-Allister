import type { Metadata } from "next";
import { getSessionProfile, isStaff } from "@/lib/auth/session";
import { countMyOrders, getFavoriteIds, listFavoriteProducts } from "@/features/account/queries";
import { AccountLogin, AccountShell } from "@/features/account/ui/account-shell";
import { ProductCard } from "@/features/catalog/ui/product-card";
import { ArrowIcon } from "@/components/ui";

export const metadata: Metadata = { title: "Me gusta", robots: { index: false } };

export default async function MeGustaPage() {
  const profile = await getSessionProfile();
  if (!profile || profile.disabled) return <AccountLogin next="/cuenta/me-gusta" />;

  const [favorites, products, orders] = await Promise.all([getFavoriteIds(profile.id), listFavoriteProducts(profile.id), countMyOrders(profile.id)]);
  const summary = { user: { name: profile.full_name, email: profile.email, isAdmin: isStaff(profile) }, favorites };

  return (
    <AccountShell profile={profile} summary={summary} active="me-gusta" counts={{ compras: orders }}>
      {products.length === 0 ? (
        <div className="empty acct-empty">
          <svg className="acct-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true"><path d="M12 20.2s-7.6-4.6-8.9-9.6C2.4 7.7 4.2 4.8 7.3 4.8c2 0 3.5 1.1 4.7 2.9 1.2-1.8 2.7-2.9 4.7-2.9 3.1 0 4.9 2.9 4.2 5.8-1.3 5-8.9 9.6-8.9 9.6Z" /></svg>
          <h2 className="empty__title">Todavía no guardas anteojos.</h2>
          <p className="muted">Toca el corazón en cualquier modelo para guardarlo aquí y volver a verlo cuando quieras.</p>
          <a href="/coleccion" className="btn btn--dark"><span>Explorar la colección</span><i className="btn__icon"><ArrowIcon /></i></a>
        </div>
      ) : (
        <>
          <p className="muted acct-note acct-note--top">Toca el corazón para quitar un modelo. Si te arrepientes, vuelve a tocarlo antes de salir.</p>
          <h2 className="sr-only">Anteojos guardados</h2>
          <div className="pgrid acct-favs">{products.map((p, i) => <ProductCard key={p.id} p={p} priority={i < 4} liked />)}</div>
        </>
      )}
    </AccountShell>
  );
}
