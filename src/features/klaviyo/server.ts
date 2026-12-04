import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { buildOrderEvents, klaviyoConfig, sendKlaviyoEvents, type KlaviyoOrder, type OrderEventKind } from "@/lib/klaviyo";
import type { OrderMailKind } from "@/features/mail/types";

/* Pedido → Klaviyo. Se llama desde sendOrderMail (mismos puntos de cambio de estado que el correo transaccional).
   El correo del pedido sigue saliendo por Gmail; Klaviyo solo recibe eventos para flujos de marketing. */

const KIND: Partial<Record<OrderMailKind, OrderEventKind>> = {
  received: "started", // pedido creado, pendiente de pago → flujo de checkout abandonado
  paid: "placed", // pago confirmado → Placed Order + Ordered Product
  shipped: "fulfilled",
  cancelled: "cancelled",
};

const CATEGORY: Record<string, string> = { sol: "Anteojos de sol", optico: "Anteojos ópticos", lectura: "Anteojos de lectura" };

async function loadOrder(orderId: string): Promise<KlaviyoOrder | null> {
  const db = createAdminClient();
  const { data: o } = await db
    .from("orders")
    .select("id, number, guest_email, guest_name, guest_phone, guest_token, subtotal_clp, discount_clp, shipping_clp, total_clp, promo_code, address, tracking, paid_at")
    .eq("id", orderId)
    .maybeSingle();
  if (!o) return null;
  const { data: rows } = await db.from("order_items").select("product_id, name, sku, variant_label, quantity, unit_price_clp, image_url").eq("order_id", orderId);
  const items = rows ?? [];
  const ids = [...new Set(items.map((i) => i.product_id))];
  const products = new Map<string, { slug: string; image_url: string | null; kind: string }>();
  if (ids.length) {
    const { data: prods } = await db.from("products").select("id, slug, image_url, kind").in("id", ids);
    for (const p of prods ?? []) products.set(p.id, p);
  }
  const a = o.address;
  return {
    id: o.id,
    number: o.number,
    email: o.guest_email,
    name: o.guest_name,
    phone: o.guest_phone || null,
    totalClp: o.total_clp,
    subtotalClp: o.subtotal_clp,
    discountClp: o.discount_clp,
    shippingClp: o.shipping_clp,
    promoCode: o.promo_code,
    address: { street: a?.street ?? null, number: a?.number ?? null, apartment: a?.apartment ?? null, comuna: a?.comuna ?? null, city: a?.city ?? null, region: a?.region ?? null, postalCode: a?.postal_code ?? null },
    tracking: o.tracking,
    paidAt: o.paid_at,
    orderUrl: `${publicEnv.siteUrl}/pedido/${o.id}?k=${o.guest_token}`,
    items: items.map((i) => {
      const p = products.get(i.product_id);
      return {
        productId: i.product_id,
        sku: i.sku,
        name: i.name,
        variantLabel: i.variant_label,
        quantity: i.quantity,
        unitPriceClp: i.unit_price_clp,
        url: p ? `/lentes/${p.slug}` : null,
        imageUrl: i.image_url ?? p?.image_url ?? null,
        category: p ? (CATEGORY[p.kind] ?? null) : null,
      };
    }),
  };
}

async function sendOrderEvents(orderId: string, kind: OrderEventKind): Promise<void> {
  try {
    const cfg = klaviyoConfig();
    if (!cfg) return;
    const order = await loadOrder(orderId);
    if (!order) return;
    await sendKlaviyoEvents(cfg, buildOrderEvents(order, kind, publicEnv.siteUrl));
  } catch (e) {
    console.error("[klaviyo] pedido", orderId, kind, e instanceof Error ? e.message : e);
  }
}

/**
 * Programa los eventos del pedido para después de responder (checkout/webhook no esperan a Klaviyo).
 * Sin KLAVIYO_PRIVATE_KEY o en estados sin evento (preparing, delivered) no hace nada. Nunca lanza.
 */
export async function queueKlaviyoOrderEvents(orderId: string, mailKind: OrderMailKind): Promise<void> {
  const kind = KIND[mailKind];
  if (!kind || !klaviyoConfig()) return;
  try {
    after(() => sendOrderEvents(orderId, kind));
  } catch {
    // Fuera de un request (scripts) no hay `after`.
    await sendOrderEvents(orderId, kind);
  }
}
