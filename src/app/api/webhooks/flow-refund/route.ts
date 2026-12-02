import { NextResponse, type NextRequest } from "next/server";
import { getFlowRefundStatus } from "@/lib/payments/flow";
import { applyRefundStatus } from "@/features/payments/sync";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * urlCallBack de los reembolsos de Flow: POST con el campo `token`
 * (application/x-www-form-urlencoded) cuando el receptor acepta o rechaza.
 * No trae firma: el estado real se lee siempre de /refund/getStatus firmado con
 * nuestra secretKey, y solo se actualizan reembolsos que creamos nosotros.
 */
export async function POST(request: NextRequest) {
  try {
    const form = await request.formData().catch(() => null);
    const raw = form?.get("token");
    const token = typeof raw === "string" ? raw.trim() : "";
    if (!/^[A-Za-z0-9]{10,100}$/.test(token)) return NextResponse.json({ received: true });

    const ip = (request.headers.get("x-real-ip") ?? "").trim() || (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
    const { data: permitido } = await createAdminClient().rpc("rate_allow", { p_key: `flowrefund:${ip}`, p_max: 60, p_window_min: 10, p_max_day: 5000 });
    if (permitido !== true) return NextResponse.json({ received: true }, { status: 429 });

    const st = await getFlowRefundStatus(token);
    if (!st) return NextResponse.json({ received: true });
    await applyRefundStatus(st);
    return NextResponse.json({ received: true });
  } catch (e) {
    console.error("[flow refund webhook] error", e instanceof Error ? e.message : e);
    return NextResponse.json({ received: false }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, service: "flow-refund-webhook" });
}
