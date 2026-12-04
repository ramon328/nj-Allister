import { NextResponse } from "next/server";
import { getAccountSummary } from "@/features/account/queries";

export const dynamic = "force-dynamic";

/**
 * Resumen de sesión para el header (menú de usuario + corazones). Se pide desde el cliente
 * para que el catálogo y las fichas sigan siendo estáticas (ISR) aunque haya sesión.
 */
export async function GET() {
  const summary = await getAccountSummary();
  return NextResponse.json(summary, { headers: { "Cache-Control": "private, no-store" } });
}
