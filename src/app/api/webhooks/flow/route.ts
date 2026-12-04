import { NextResponse, type NextRequest } from "next/server";
import { getFlowStatus } from "@/lib/payments/flow";
import { applyFlowStatus } from "@/lib/payments/confirm";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * urlConfirmation de Flow: POST server-to-server con el campo `token`
 * (application/x-www-form-urlencoded). No trae firma: la verdad siempre viene de
 * /payment/getStatus firmado con nuestra secretKey, así que un aviso forjado
 * solo puede hacernos verificar un cobro real. Flow espera HTTP 200 rápido.
 */
export async function POST(request: NextRequest) {
  try {
    const form = await request.formData().catch(() => null);
    const raw = form?.get("token");
    const token = typeof raw === "string" ? raw.trim() : "";
    if (!/^[A-Za-z0-9]{10,100}$/.test(token)) return NextResponse.json({ received: true });

    const ip = (request.headers.get("x-real-ip") ?? "").trim() || (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
    const admin = createAdminClient();
    const { data: permitido } = await admin.rpc("rate_allow", { p_key: `flowwh:${ip}`, p_max: 120, p_window_min: 10, p_max_day: 50000 });
    if (permitido !== true) return NextResponse.json({ received: true }, { status: 429 });

    const pago = await getFlowStatus(token);
    await applyFlowStatus(pago);
    return NextResponse.json({ received: true });
  } catch (e) {
    console.error("[flow webhook] error", e instanceof Error ? e.message : e);
    return NextResponse.json({ received: false }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, service: "flow-webhook" });
}
