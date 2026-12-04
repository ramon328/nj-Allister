import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/tokens";

/** Devuelve de Supabase (confirmación de correo) con ?code= y sella la sesión en las cookies. */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeNext(url.searchParams.get("next"), "/cuenta");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, request.url));
    console.error("[auth/callback]", error.message);
  }
  return NextResponse.redirect(new URL("/cuenta?error=login&next=" + encodeURIComponent(next), request.url));
}