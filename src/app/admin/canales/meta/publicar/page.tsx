import Link from "next/link";
import { Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { publicEnv } from "@/lib/env";
import { formatCLP } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { PUBLISH_SCOPES } from "@/lib/meta/graph";
import { defaultCaption } from "@/lib/meta/api";
import { getMetaConnection } from "@/features/meta/server";
import { PublishForm, type PublishProduct } from "@/features/meta/ui/meta-admin";
import { MetaTabs } from "@/features/meta/ui/meta-shell";

export const metadata = { title: "Publicar en Instagram · Meta · Admin" };

/** Publicar un producto en el Instagram conectado (foto o carrusel), con confirmación. */
export default async function PublishPage() {
  await requireAdmin();
  const { conn } = await getMetaConnection();
  const connected = Boolean(conn?.hasToken && conn.fb_user_id);
  const canPublish = Boolean(conn?.granted_scopes.some((sc) => (PUBLISH_SCOPES as readonly string[]).includes(sc)));

  let products: PublishProduct[] = [];
  if (connected && conn?.ig_user_id) {
    const { data, error } = await createAdminClient().from("products").select("id, name, slug, price_clp, image_url, gallery_images").eq("active", true).order("name").limit(500);
    if (error) console.error("[meta] productos", error.message);
    products = (data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      images: [...new Set([p.image_url, ...(p.gallery_images ?? [])].filter((x): x is string => Boolean(x)))],
      caption: defaultCaption({ name: p.name, priceLabel: formatCLP(p.price_clp), url: `${publicEnv.siteUrl}/lentes/${p.slug}` }),
    }));
  }

  return (
    <div className="stack">
      <div>
        <p><Link href="/admin/canales" className="link-underline">← Canales</Link></p>
        <h1 className="h2">Meta</h1>
      </div>
      <MetaTabs current="publicar" />
      <h2 className="h4">Publicar un producto en Instagram</h2>
      {!connected ? (
        <Banner tone="info">Primero conecta Meta en <Link href="/admin/canales/meta">la vista de Meta</Link>.</Banner>
      ) : conn?.needs_reconnect ? (
        <Banner tone="error">La conexión con Meta expiró. <Link href="/admin/canales/meta">Reconecta</Link> para publicar.</Banner>
      ) : !conn?.ig_user_id ? (
        <Banner tone="info">Elige la página con el Instagram de Allister en <Link href="/admin/canales/meta">la vista de Meta</Link>.</Banner>
      ) : !canPublish ? (
        <Banner tone="warn">Falta el permiso para publicar contenido en Instagram. Reconecta en <Link href="/admin/canales/meta">la vista de Meta</Link> y acéptalo.</Banner>
      ) : (
        <>
          <p className="muted">Se publica en <strong>@{conn.ig_username}</strong>. Las fotos se convierten a JPEG (formato que exige Instagram) y se suben al almacenamiento público de la tienda. Queda registrado en la auditoría del panel.</p>
          <PublishForm products={products} igUsername={conn.ig_username ?? ""} />
        </>
      )}
    </div>
  );
}
