import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runPublisher } from "@/features/calendar/server";

export const dynamic = "force-dynamic";
// Los reels pueden tardar en procesarse: hasta 5 minutos por ejecución (lo que no alcance sigue en la próxima).
export const maxDuration = 300;

/**
 * Publicación automática del Calendario (Vercel Cron cada 5 minutos, ver vercel.json). Toma los posts
 * vencidos de forma atómica y los publica en Instagram. Sin Instagram conectado no toma nada.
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
    const r = await runPublisher({ source: "cron", deadline: Date.now() + 270_000 });
    if (r.claimed || !r.ok) console.log(`[cron calendario] ${r.message}`);
    return NextResponse.json(r);
  } catch (e) {
    console.error("[cron calendario]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
