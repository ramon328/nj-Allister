import { Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { PageHeader } from "@/features/admin/ui/page";
import { adminSocialPosts, metaSocialStatus, type AdminSocialPost } from "@/features/social/server";
import { AdminSocial } from "@/features/social/ui/admin-social";

export const metadata = { title: "Contenido social · Marketing · Admin" };
// La sincronización con Meta descarga videos: hasta 5 minutos.
export const maxDuration = 300;

export default async function SocialPage() {
  await requireAdmin();
  const [posts, meta] = await Promise.all([
    adminSocialPosts().catch((e: unknown): AdminSocialPost[] | null => {
      console.error("[social] panel", e instanceof Error ? e.message : e);
      return null;
    }),
    metaSocialStatus(),
  ]);
  return (
    <div className="stack">
      <PageHeader
        title="Contenido social"
        back={{ href: "/admin/canales", label: "Crecimiento" }}
        subtitle="Reels, posts y anuncios con el lente que aparece. Se muestran en la ficha del producto (“Visto en Instagram”) y en la sección de reels de la portada."
      />
      {posts ? <AdminSocial posts={posts} meta={meta} /> : <Banner tone="error">No se pudo cargar el contenido social. Recarga la página en un momento.</Banner>}
    </div>
  );
}
