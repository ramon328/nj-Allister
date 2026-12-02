import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "./database.types";

// Refresca la sesión en cada request y devuelve los claims (o null).
// Con checkAdmin=true consulta además si el usuario es admin/superadmin (una llamada RPC, solo con sesión).
export async function updateSession(request: NextRequest, requestHeaders: Headers, checkAdmin = false) {
  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const supabase = createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request: { headers: requestHeaders } });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims ?? null;
  let isAdmin = false;
  if (checkAdmin && claims) {
    const { data: admin } = await supabase.rpc("is_admin");
    isAdmin = admin === true;
  }
  return { response, claims, isAdmin };
}
