import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { test, expect } from "@playwright/test";
import { bestPromotion, computeTotals, type PromoLine, type PromotionRule } from "@/features/promotions/compute";

/**
 * Promociones: el SQL real (compute_promotion y create_guest_order de 0019) contra compute.ts.
 * TODO corre dentro de UNA transacción que siempre se revierte (ROLLBACK): las promociones de
 * prueba, el código temporal, el stock descontado y los pedidos creados no quedan en la base.
 */
test.skip(({ isMobile }) => isMobile, "Sin navegador: basta una vez.");
test.describe.configure({ mode: "serial" });

const EMAIL = "qa.e2e.promotions@example.com";

function client(): pg.Client {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Falta DATABASE_URL");
  const ca = readFileSync(path.join(__dirname, "..", "supabase", "prod-ca-2021.crt"), "utf8");
  return new pg.Client({ connectionString: url.replace(/[?&]sslmode=[^&]*/, ""), ssl: { ca, rejectUnauthorized: true } });
}

type Prod = { id: string; price_clp: number; kind: string; stock: number };
type SqlPromo = { promotion_id: string | null; label: string | null; combinable: boolean | null; discount_clp: number; free_units: number[] };

test("compute_promotion (SQL) y compute.ts coinciden; create_guest_order cobra lo mismo que el adelanto", async () => {
  test.skip(!process.env.DATABASE_URL, "Sin DATABASE_URL.");
  const db = client();
  await db.connect();
  try {
    await db.query("begin");
    await db.query("set local lock_timeout = '3s'; set local statement_timeout = '20s'");

    // Productos reales con stock y sin opciones obligatorias, de precios distintos.
    const { rows: prods } = await db.query<Prod>(
      "select id, price_clp, kind::text as kind, stock from products where active and stock >= 3 and jsonb_array_length(options) = 0 order by price_clp desc, id limit 40",
    );
    const distinct = [...new Map(prods.map((p) => [p.price_clp, p])).values()];
    test.skip(prods.length < 4, "Faltan productos con stock para la prueba.");
    const [a, b, c, d] = distinct.length >= 4 ? distinct : prods;

    // Solo promociones de prueba (las reales quedan intactas al revertir).
    await db.query("update promotions set active = false");
    const { rows: [col] } = await db.query<{ collection_id: string }>("select collection_id from product_collections where product_id = $1 limit 1", [a.id]);
    const ins = async (sql: string, params: unknown[] = []) => (await db.query<{ id: string; created_at: Date }>(sql, params)).rows[0];
    const r2x1 = await ins("insert into promotions (name, label, type, buy_qty, free_qty, starts_at, ends_at) values ('QA 2x1', '2x1', 'buy_x_get_y', 2, 1, now() - interval '1 day', now() + interval '1 day') returning id, created_at");
    const rules: PromotionRule[] = [
      { id: r2x1.id, label: "2x1", type: "buy_x_get_y", buyQty: 2, freeQty: 1, percent: null, startsAt: new Date(Date.now() - 86_400_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(), combinable: false, priority: 0, createdAt: r2x1.created_at.toISOString(), productIds: null },
    ];

    const cases: Array<{ name: string; lines: PromoLine[] }> = [
      { name: "1 unidad", lines: [{ productId: a.id, unitPrice: a.price_clp, quantity: 1 }] },
      { name: "2 de distinto precio", lines: [{ productId: a.id, unitPrice: a.price_clp, quantity: 1 }, { productId: b.id, unitPrice: b.price_clp, quantity: 1 }] },
      { name: "3 unidades", lines: [{ productId: c.id, unitPrice: c.price_clp, quantity: 1 }, { productId: a.id, unitPrice: a.price_clp, quantity: 1 }, { productId: b.id, unitPrice: b.price_clp, quantity: 1 }] },
      { name: "4 unidades", lines: [{ productId: a.id, unitPrice: a.price_clp, quantity: 1 }, { productId: b.id, unitPrice: b.price_clp, quantity: 1 }, { productId: c.id, unitPrice: c.price_clp, quantity: 1 }, { productId: d.id, unitPrice: d.price_clp, quantity: 1 }] },
      { name: "cantidad 3 + 1", lines: [{ productId: a.id, unitPrice: a.price_clp, quantity: 3 }, { productId: d.id, unitPrice: d.price_clp, quantity: 1 }] },
      { name: "recargo de opción (+2000)", lines: [{ productId: b.id, unitPrice: b.price_clp + 2000, quantity: 1 }, { productId: b.id, unitPrice: b.price_clp, quantity: 1 }] },
      { name: "precios iguales", lines: [{ productId: a.id, unitPrice: 15000, quantity: 1 }, { productId: b.id, unitPrice: 15000, quantity: 2 }] },
    ];
    const sqlPromo = async (lines: PromoLine[]) =>
      (await db.query<SqlPromo>("select * from compute_promotion($1::jsonb)", [JSON.stringify(lines.map((l) => ({ product_id: l.productId, unit_price_clp: l.unitPrice, quantity: l.quantity })))])).rows[0];
    const check = async (label: string, rs: PromotionRule[]) => {
      for (const cs of cases) {
        const sql = await sqlPromo(cs.lines);
        const ts = bestPromotion(cs.lines, rs);
        expect({ disc: sql.discount_clp, free: sql.free_units, id: sql.promotion_id }, `${label} · ${cs.name}`).toEqual({ disc: ts.discount, free: ts.freeUnits, id: ts.promotion?.id ?? null });
      }
    };
    await check("2x1 toda la tienda", rules);

    // 20% solo en la colección de `a` (compite con el 2x1: gana el mayor descuento).
    if (col) {
      const rPct = await ins("insert into promotions (name, label, type, percent, applies_to, collection_ids, starts_at, priority) values ('QA 20% colección', '20%', 'percent_collection', 20, 'collections', array[$1::uuid], now() - interval '1 day', 1) returning id, created_at", [col.collection_id]);
      const { rows: inCol } = await db.query<{ product_id: string }>("select product_id from product_collections where collection_id = $1", [col.collection_id]);
      const both: PromotionRule[] = [...rules, { ...rules[0], id: rPct.id, label: "20%", type: "percent_collection", percent: 20, buyQty: 2, freeQty: 1, endsAt: null, priority: 1, createdAt: rPct.created_at.toISOString(), productIds: inCol.map((r) => r.product_id) }];
      await check("2x1 + 20% colección", both);
      await db.query("update promotions set active = false where id = $1", [rPct.id]);
    }

    // RPC real: carro de 2 productos, sin código y con un código temporal del 10% (no combinable).
    await db.query("insert into promo_codes (code, discount_pct) values ('QATX10', 10) on conflict (code) do update set active = true, discount_pct = 10, expires_at = null, max_uses = null, min_subtotal_clp = 0");
    const { rows: [settings] } = await db.query<{ shipping_clp: number; free_shipping_min_clp: number }>("select shipping_clp, free_shipping_min_clp from shop_settings where id = 1");
    const cart: PromoLine[] = [{ productId: a.id, unitPrice: a.price_clp, quantity: 1 }, { productId: b.id, unitPrice: b.price_clp, quantity: 1 }];
    const place = async (code: string | null) => {
      const { rows: [o] } = await db.query<{ new_order_id: string }>(
        "select * from create_guest_order($1::jsonb, $2::jsonb, '{\"street\":\"QA\"}'::jsonb, $3::uuid, 'e2e', 'QA promociones: transacción revertida', $4)",
        [JSON.stringify(cart.map((l) => ({ product_id: l.productId, quantity: l.quantity, unit_price_clp: l.unitPrice, options: [] }))), JSON.stringify({ name: "QA E2E", email: EMAIL, phone: "+56912345678" }), randomUUID(), code],
      );
      const { rows: [row] } = await db.query<{ subtotal_clp: number; discount_clp: number; shipping_clp: number; total_clp: number; promo_code: string | null; promotion_label: string | null; promotion_id: string | null }>(
        "select subtotal_clp, discount_clp, shipping_clp, total_clp, promo_code, promotion_label, promotion_id from orders_view where id = $1", [o.new_order_id]);
      const { rows: items } = await db.query<{ product_id: string; promo_free_units: number }>("select product_id, promo_free_units from order_items where order_id = $1", [o.new_order_id]);
      return { row, items };
    };
    for (const code of [null, "QATX10"]) {
      const expected = computeTotals({ lines: cart, rules, codePct: code ? 10 : 0, freeShippingMin: settings.free_shipping_min_clp, shipping: settings.shipping_clp });
      const { row, items } = await place(code);
      expect({ subtotal: row.subtotal_clp, discount: row.discount_clp, shipping: row.shipping_clp, total: row.total_clp }, `pedido con código ${code}`).toEqual({ subtotal: expected.subtotal, discount: expected.discount, shipping: expected.shipping, total: expected.total });
      expect(row.promotion_label).toBe(expected.promotion?.label ?? null);
      expect(row.promo_code).toBe(expected.codeApplied ? code : null);
      // La unidad gratis queda marcada en el ítem más barato.
      const cheap = a.price_clp <= b.price_clp ? a.id : b.id;
      expect(items.find((i) => i.product_id === cheap)?.promo_free_units).toBe(expected.promotion ? 1 : 0);
    }
  } finally {
    await db.query("rollback").catch(() => undefined);
    await db.end();
  }
  // Nada quedó: ni pedidos de prueba ni promociones QA.
  const check = client();
  await check.connect();
  try {
    expect((await check.query("select count(*)::int n from orders where guest_email = $1", [EMAIL])).rows[0].n).toBe(0);
    expect((await check.query("select count(*)::int n from promotions where name like 'QA %'")).rows[0].n).toBe(0);
    expect((await check.query("select count(*)::int n from promotions where active")).rows[0].n).toBeGreaterThan(0);
  } finally {
    await check.end();
  }
});
