import { draftMode } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionProfile, isStaff } from "@/lib/auth/session";
import { CMS_PAGES } from "@/features/cms/schemas";

export const dynamic = "force-dynamic";

const PATHS = new Set<string>(CMS_PAGES.map((p) => p.path));

/** Solo rutas conocidas del sitio (sin redirecciones abiertas): páginas del CMS o una colección. */
function safePath(ruta: string | null): string {
  if (!ruta) return "/";
  if (PATHS.has(ruta)) return ruta;
  const m = /^\/coleccion(?:\?c=([a-z0-9][a-z0-9-]{1,63}))?$/.exec(ruta);
  return m ? ruta : "/";
}

/**
 * Vista previa de borradores del CMS (Draft Mode de Next):
 *   GET /api/admin/contenido/vista-previa[?ruta=/nosotros] → activa y abre esa página con borradores
 *   GET /api/admin/contenido/vista-previa?salir=1        → la desactiva y vuelve al editor
 * Solo admins. Además, el sitio vuelve a verificar el rol antes de leer borradores, así que la
 * cookie sola no muestra nada. El editor la carga en un iframe (mismo origen, ver next.config.ts).
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const draft = await draftMode();
  if (params.get("salir") === "1") {
    draft.disable();
    redirect("/admin/contenido");
  }
  if (!isStaff(await getSessionProfile())) {
    return new Response("Solo administradores.", { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  draft.enable();
  redirect(safePath(params.get("ruta")));
}
