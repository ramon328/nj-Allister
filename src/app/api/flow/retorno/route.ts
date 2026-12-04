import { NextResponse, type NextRequest } from "next/server";
import { flowIsProcessing, getFlowStatus, orderIdFromCommerceOrder } from "@/lib/payments/flow";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * urlReturn de Flow: el navegador del comprador vuelve aquí con un POST (campo
 * `token`). Se consulta el estado real a Flow y se redirige (303 → GET) a la
 * página del pedido con ?estado=ok|error|pendiente. Aquí no se confirma nada:
 * eso lo hacen el webhook y la conciliación de la página del pedido.
 */
async function handle(request: NextRequest, token: string): Promise<NextResponse> {
  const to = (path: string) => NextResponse.redirect(new URL(path, request.nextUrl.origin), 303);
  if (!/^[A-Za-z0-9]{10,100}$/.test(token)) return to("/pedido");
  try {
    const ip = (request.headers.get("x-real-ip") ?? "").trim() || (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
    const { data: permitido } = await createAdminClient().rpc("rate_allow", { p_key: `flowret:${ip}`, p_max: 60, p_window_min: 10, p_max_day: 2000 });
    if (permitido !== true) return to("/pedido");
    const pago = await getFlowStatus(token);
    const orderId = orderIdFromCommerceOrder(pago.commerceOrder);
    if (!orderId) return to("/pedido");
    const estado = pago.status === 2 ? "ok" : pago.status === 3 || pago.status === 4 ? "error" : flowIsProcessing(pago) ? "pendiente" : null;
    return to(`/pedido/${orderId}${estado ? `?estado=${estado}` : ""}`);
  } catch (e) {
    console.error("[flow retorno]", e instanceof Error ? e.message : e);
    return to("/pedido");
  }
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const raw = form?.get("token");
  return handle(request, typeof raw === "string" ? raw.trim() : "");
}

export async function GET(request: NextRequest) {
  return handle(request, (request.nextUrl.searchParams.get("token") ?? "").trim());
}
