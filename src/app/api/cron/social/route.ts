import crypto from "node:crypto";
import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { syncSocialFromMeta } from "@/features/social/server";
import { SOCIAL_TAG } from "@/features/social/queries";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Sincronización diaria del contenido social con Meta (Vercel Cron, ver vercel.json): métricas de
 * reels/posts/anuncios y publicaciones nuevas (entran OCULTAS). Sin conexión con Meta no hace nada.
 * Vercel manda `Authorization: Bearer ${CRON_SECRET}`; sin secreto no corre.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (!secret || Buffer.byteLength(auth) !== Buffer.byteLength(expected) || !crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const r = await syncSocialFromMeta({ deadline: Date.now() + 240_000 });
    if (r.created || r.updated) revalidateTag(SOCIAL_TAG, { expire: 0 });
    console.log(`[cron social] ${r.message}`);
    return NextResponse.json({ ok: r.ok, created: r.created, updated: r.updated, message: r.message });
  } catch (e) {
    console.error("[cron social]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
