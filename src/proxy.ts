import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";
import { persistAttribution } from "@/lib/analytics/attribution";

/**
 * 1) Modo "Próximamente" en producción pública (COMING_SOON=1): todo el sitio
 *    muestra la página de espera, salvo panel, login, webhooks y cron.
 *    Un admin/superadmin con sesión iniciada ve el sitio completo (vista privada).
 * 2) Refresco de sesión Supabase. 3) Gate de /admin: sin sesión → /login.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const passthrough = pathname.startsWith("/auth/") || pathname.startsWith("/api/webhooks/") || pathname.startsWith("/api/cron/");
  if (passthrough) return NextResponse.next();

  const comingSoon = process.env.COMING_SOON === "1";
  const soonAllowed = pathname === "/proximamente" || pathname.startsWith("/admin") || pathname === "/login" || pathname.startsWith("/api/") || pathname.startsWith("/tarjeta");

  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"].filter((k) => !process.env[k]);
  if (missing.length) {
    console.error("[proxy] faltan variables de entorno:", missing.join(", "));
    return new NextResponse("Sitio en mantenimiento. Vuelve en unos minutos.", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }

  const requestHeaders = new Headers(request.headers);
  const gated = comingSoon && !soonAllowed;
  const { response, claims, isAdmin } = await updateSession(request, requestHeaders, gated);
  if (gated && !isAdmin) {
    const url = request.nextUrl.clone();
    url.pathname = "/proximamente";
    url.search = "";
    const rewrite = NextResponse.rewrite(url);
    for (const cookie of response.cookies.getAll()) rewrite.cookies.set(cookie);
    return rewrite;
  }
  if (pathname.startsWith("/admin") && !claims) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }
  // Origen de la visita (UTM / referente / clic de anuncio) para atribuir ventas. No lanza.
  if (request.method === "GET" && !pathname.startsWith("/admin") && !pathname.startsWith("/api/")) persistAttribution(request.nextUrl, request.headers.get("referer"), request.cookies, response);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|assets/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4|woff2)$).*)"],
};
