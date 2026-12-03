import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp } from "@/lib/auth/tokens";

export const dynamic = "force-dynamic";

const body = z.object({ post: z.string().uuid(), kind: z.enum(["click", "add_to_cart"]) });

/**
 * Contador por reel (clic para abrirlo / agregar al carro desde el reel) para ver en el panel qué reel vende.
 * Sin datos personales; límite por IP con el mismo rate_allow del sitio. Siempre 204 (no revela nada).
 */
export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new NextResponse(null, { status: 204 });
  const db = createAdminClient();
  const ip = await clientIp();
  const { data: allowed } = await db.rpc("rate_allow", { p_key: `reel:${ip}:${parsed.data.post}:${parsed.data.kind}`, p_max: 3, p_window_min: 30, p_max_day: 20000 });
  if (allowed === true) {
    const { error } = await db.rpc("social_post_track", { p_post: parsed.data.post, p_kind: parsed.data.kind });
    if (error) console.error("[social] contador", error.message);
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
