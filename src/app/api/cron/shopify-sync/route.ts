import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runShopifySync } from "@/features/shopify-sync/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Sincronización Shopify → Allister cada 6 horas (Vercel Cron, ver vercel.json).
 * Primero pregunta a Shopify con ETags si cambió algo; si no, termina sin descargar.
 * Lo que no alcance en el tiempo queda pendiente y lo retoma la siguiente ejecución.
 * Vercel manda `Authorization: Bearer ${CRON_SECRET}`; sin secreto no corre.
 * ?dry=1 simula sin escribir; ?force=1 ignora los ETags (siempre compara todo).
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (!secret || Buffer.byteLength(auth) !== Buffer.byteLength(expected) || !crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const dryRun = request.nextUrl.searchParams.get("dry") === "1";
  const force = request.nextUrl.searchParams.get("force") === "1";
  try {
    const r = await runShopifySync({ trigger: "cron", dryRun, useEtags: !force, deadline: Date.now() + 250_000 });
    console.log(`[cron shopify-sync] ${r.status}: ${r.message}`);
    return NextResponse.json({ ok: r.status === "ok" || r.status === "partial" || r.status === "skipped", runId: r.runId, status: r.status, message: r.message, stats: r.stats });
  } catch (e) {
    console.error("[cron shopify-sync]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
