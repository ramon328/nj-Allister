import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { publicEnv } from "@/lib/env";
import { adminListCollections, getSettings } from "@/features/catalog/queries";
import { countOrdersByStatus, getOrderAdmin, listOrders, salesSummary } from "@/features/orders/queries";
import { ORDER_STATUS_LABEL, ORDER_STATUSES, ORDER_TRANSITIONS } from "@/features/orders/schemas";
import { getEncryptedRefreshToken, getMailSettings } from "@/features/mail/settings";
import { activeTransportKind } from "@/features/mail/send";
import { MAIL_TEMPLATE_INFO, MAIL_TEMPLATE_KEYS } from "@/features/mail/keys";
import type { OrderStatus, OrderView } from "@/lib/supabase/database.types";
import { flowKpis, listFlowPayments } from "@/features/payments/queries";
import { getFlowLive, FLOW_STATUS_LABEL, flowMedia } from "@/features/payments/live";
import { REFUND_STATUS_LABEL, refundedTotal } from "@/features/payments/refunds";
import { checkFlowConnection, flowEnvironment } from "@/lib/payments/flow";
import { getTikTokSummary } from "@/features/tiktok/summary";
import { adminListPromotions } from "@/features/promotions/queries";
import { defineRead } from "./define";
import { clip, findProducts, KIND_LABEL, maskEmail, productFilterSchema, resolveProduct } from "./helpers";

const statusEnum = z.enum(ORDER_STATUSES as [OrderStatus, ...OrderStatus[]]);

function orderBrief(o: OrderView) {
  return {
    id: o.id,
    numero: o.number,
    fecha: o.created_at,
    estado: o.status,
    estado_texto: ORDER_STATUS_LABEL[o.status].label,
    cliente: o.guest_name,
    correo: maskEmail(o.guest_email),
    total_clp: o.total_clp,
    unidades: o.units,
  };
}

/** Pedido por id (uuid) o número (#123). */
export async function resolveOrderId(ref: string): Promise<string | null> {
  const r = ref.trim().replace(/^#/, "");
  if (/^[0-9a-f-]{36}$/i.test(r)) return r;
  if (!/^\d{1,9}$/.test(r)) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("orders").select("id").eq("number", Number(r)).maybeSingle();
  return data?.id ?? null;
}

export const readTools = [
  defineRead({
    name: "buscar_productos",
    description: "Busca productos del catálogo (incluye ocultos) por nombre/SKU, tipo, colección, visibilidad, stock u oferta. Devuelve id, SKU, precio, precio tachado, stock y si está visible.",
    schema: productFilterSchema.extend({ limite: z.number().int().min(1).max(50).optional().describe("Máximo de resultados (por defecto 20).") }),
    run: async ({ limite, ...filter }) => {
      const { items, total } = await findProducts({ filter, limit: limite ?? 20 });
      return {
        total,
        mostrados: items.length,
        productos: items.map((p) => ({
          id: p.id,
          sku: p.sku,
          nombre: p.name,
          tipo: KIND_LABEL[p.kind],
          precio_clp: p.price_clp,
          precio_tachado_clp: p.compare_price_clp,
          stock: p.stock,
          visible: p.active,
          destacado: p.featured,
        })),
      };
    },
  }),

  defineRead({
    name: "ver_producto",
    description: "Detalle completo de un producto por id, SKU o slug: descripción, características, fotos, colecciones.",
    schema: z.object({ producto: z.string().trim().min(1).max(100).describe("id, SKU o slug") }),
    run: async ({ producto }) => {
      const p = await resolveProduct(producto);
      if (!p) return { error: `No encontré el producto "${producto}".` };
      const supabase = await createClient();
      const { data: pcs } = await supabase.from("product_collections").select("collection_id").eq("product_id", p.id);
      const ids = (pcs ?? []).map((r) => r.collection_id);
      const { data: cols } = ids.length ? await supabase.from("collections").select("slug, name").in("id", ids) : { data: [] };
      return {
        id: p.id,
        sku: p.sku,
        slug: p.slug,
        nombre: p.name,
        codigo_modelo: p.model_code,
        color: p.color_label,
        tipo: KIND_LABEL[p.kind],
        descripcion: clip(p.description, 800),
        caracteristicas: p.features,
        precio_clp: p.price_clp,
        precio_tachado_clp: p.compare_price_clp,
        stock: p.stock,
        visible: p.active,
        destacado: p.featured,
        etiquetas: p.tags,
        colecciones: (cols ?? []).map((c) => c.slug),
        foto_principal: p.image_url,
        fotos_galeria: p.gallery_images.length,
        url_tienda: `${publicEnv.siteUrl}/lentes/${p.slug}`,
        actualizado: p.updated_at,
      };
    },
  }),

  defineRead({
    name: "listar_colecciones",
    description: "Colecciones del catálogo (también son los banners/tarjetas de categorías de la portada): slug, nombre, subtítulo, etiqueta, imagen, orden, visibles y cantidad de productos.",
    schema: z.object({}),
    run: async () => {
      const cols = await adminListCollections();
      return cols.map((c) => ({ id: c.id, slug: c.slug, nombre: c.name, subtitulo: c.tagline, etiqueta: c.badge, descripcion: clip(c.description, 200), imagen: c.image_url, orden: c.sort, visible: c.active, productos: c.product_count }));
    },
  }),

  defineRead({
    name: "listar_descuentos",
    description: "Códigos de descuento: código, %, compra mínima, usos, vencimiento y si están activos.",
    schema: z.object({}),
    run: async () => {
      const supabase = await createClient();
      const { data } = await supabase.from("promo_codes").select("*").order("created_at", { ascending: false });
      return (data ?? []).map((c) => ({ codigo: c.code, porcentaje: c.discount_pct, compra_minima_clp: c.min_subtotal_clp, usos: c.uses, usos_maximos: c.max_uses, vence: c.expires_at, activo: c.active }));
    },
  }),

  defineRead({
    name: "ver_promociones",
    description: "Promociones automáticas (sin código, p. ej. 2x1): id, nombre, etiqueta, regla, a qué aplica, vigencia (hora Chile), si se suma a los códigos, prioridad y si está vigente. En el 2x1 salen gratis las unidades más baratas; no se acumula con códigos salvo que sea combinable (si no, se aplica lo que más le conviene al cliente).",
    schema: z.object({}),
    run: async () => {
      const [rows, cols] = await Promise.all([adminListPromotions(), adminListCollections()]);
      const now = Date.now();
      const cl = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-CL", { timeZone: "America/Santiago" }) : null);
      return rows.map((p) => ({
        id: p.id,
        nombre: p.name,
        etiqueta: p.label,
        regla: p.type === "buy_x_get_y" ? `Lleva ${p.buy_qty}, ${p.free_qty} gratis (las más baratas)` : `${p.percent}% automático`,
        aplica_a: p.applies_to === "all" ? "Toda la tienda" : p.applies_to === "collections" ? p.collection_ids.map((id) => cols.find((c) => c.id === id)?.name ?? id) : p.kinds.map((k) => KIND_LABEL[k]),
        comienza: cl(p.starts_at),
        termina: cl(p.ends_at),
        combinable_con_codigos: p.combinable_with_codes,
        prioridad: p.priority,
        activa: p.active,
        vigente_ahora: p.active && Date.parse(p.starts_at) <= now && (!p.ends_at || Date.parse(p.ends_at) > now),
      }));
    },
  }),

  defineRead({
    name: "ver_configuracion",
    description: "Configuración de la tienda: costo de envío, envío gratis desde, WhatsApp, frases de la barra de anuncios y qué banners se pueden editar.",
    schema: z.object({}),
    run: async () => {
      const [s, cols] = await Promise.all([getSettings(), adminListCollections()]);
      return {
        envio_clp: s.shipping_clp,
        envio_gratis_desde_clp: s.free_shipping_min_clp,
        whatsapp: s.whatsapp,
        barra_de_anuncios: s.announcement,
        banners_editables: cols.map((c) => ({ coleccion: c.slug, nombre: c.name, etiqueta: c.badge, imagen: c.image_url, visible: c.active })),
        nota_banners:
          "Editables: las tarjetas de colecciones de la portada (imagen, nombre, subtítulo, etiqueta, descripción, orden, visible) con cambiar_banner; la etiqueta de la colección 'oferta' aparece también en el hero. El hero, el banner de temporada, beneficios, blog, preguntas, Instagram, menús y contacto se editan con las herramientas del CMS (ver_contenido_sitio, editar_seccion, etc.).",
      };
    },
  }),

  defineRead({
    name: "listar_pedidos",
    description: "Pedidos recientes, opcionalmente por estado o búsqueda (número, nombre o correo). Los correos vienen parcialmente ocultos.",
    schema: z.object({
      estado: statusEnum.optional(),
      buscar: z.string().trim().max(80).optional().describe("Número de pedido, nombre o correo."),
      limite: z.number().int().min(1).max(30).optional().describe("Por defecto 15."),
    }),
    run: async ({ estado, buscar, limite }) => {
      const rows = await listOrders(estado, buscar || undefined);
      return { total: rows.length, pedidos: rows.slice(0, limite ?? 15).map(orderBrief) };
    },
  }),

  defineRead({
    name: "ver_pedido",
    description: "Detalle de un pedido por id o número: productos, montos, estado, historial, seguimiento y correos enviados.",
    schema: z.object({ pedido: z.string().trim().min(1).max(40).describe("id (uuid) o número, p. ej. 123") }),
    run: async ({ pedido }) => {
      const id = await resolveOrderId(pedido);
      const d = id ? await getOrderAdmin(id) : null;
      if (!d) return { error: `No encontré el pedido "${pedido}".` };
      const supabase = await createClient();
      const { data: mails } = await supabase.from("mail_log").select("created_at, template_key, status, error").eq("order_id", d.order.id).order("created_at", { ascending: false }).limit(15);
      const o = d.order;
      return {
        ...orderBrief(o),
        subtotal_clp: o.subtotal_clp,
        descuento_clp: o.discount_clp,
        codigo_descuento: o.promo_code,
        promocion: o.promotion_label,
        envio_clp: o.shipping_clp,
        pagado: o.paid_at,
        medio_pago: o.payment_method,
        seguimiento: o.tracking,
        comuna: o.address?.comuna ?? null,
        region: o.address?.region ?? null,
        notas_cliente: clip(o.notes, 300),
        notas_internas: clip(o.admin_notes, 300),
        estados_siguientes_permitidos: ORDER_TRANSITIONS[o.status],
        productos: d.items.map((i) => ({ nombre: i.name, sku: i.sku, variante: i.variant_label, cantidad: i.quantity, precio_unitario_clp: i.unit_price_clp, unidades_gratis_promocion: i.promo_free_units })),
        historial: d.events.slice(0, 10).map((e) => ({ fecha: e.created_at, de: e.from_status, a: e.to_status })),
        correos: (mails ?? []).map((m) => ({ fecha: m.created_at, plantilla: m.template_key, estado: m.status, error: clip(m.error, 120) })),
      };
    },
  }),

  defineRead({
    name: "resumen_ventas",
    description: "Ventas pagadas de los últimos N días (pedidos e ingresos en CLP) y conteo de pedidos por estado.",
    schema: z.object({ dias: z.number().int().min(1).max(365).optional().describe("Por defecto 30.") }),
    run: async ({ dias }) => {
      const d = dias ?? 30;
      const [sales, counts] = await Promise.all([salesSummary(d), countOrdersByStatus()]);
      return { dias: d, pedidos_pagados: sales.orders, ingresos_clp: sales.revenue, ticket_promedio_clp: sales.orders ? Math.round(sales.revenue / sales.orders) : 0, pedidos_por_estado: counts };
    },
  }),

  defineRead({
    name: "ver_pagos_flow",
    description:
      "Pagos con Flow (pasarela de la tienda): conexión, cobrado hoy/7/30 días, tasa de pago, pendientes, y lista de pedidos cobrados con Flow con su estado y reembolsos. Con `pedido` consulta además el estado EN VIVO de ese cobro en Flow (medio de pago, N° Flow). Solo lectura: los reembolsos no se hacen desde el asistente.",
    schema: z.object({
      estado: statusEnum.optional().describe("Filtra por estado del pedido."),
      buscar: z.string().trim().max(80).optional().describe("Número de pedido o correo."),
      pedido: z.string().trim().max(40).optional().describe("id o número de un pedido para consultar su cobro en vivo en Flow."),
      limite: z.number().int().min(1).max(20).optional().describe("Por defecto 10."),
    }),
    run: async ({ estado, buscar, pedido, limite }) => {
      const [kpis, list, conexion] = await Promise.all([flowKpis(), listFlowPayments({ status: estado, q: buscar || undefined, page: 1 }), checkFlowConnection()]);
      let en_vivo: unknown = undefined;
      if (pedido) {
        const id = await resolveOrderId(pedido);
        const supabase = await createClient();
        const { data: o } = id ? await supabase.from("orders").select("id, number, payment_method, payment_id, payment_url").eq("id", id).maybeSingle() : { data: null };
        if (!o) en_vivo = { error: `No encontré el pedido "${pedido}".` };
        else if (o.payment_method !== "flow") en_vivo = { error: `El pedido #${o.number} no se cobró con Flow.` };
        else {
          const live = await getFlowLive(o);
          en_vivo =
            live.kind === "ok"
              ? { pedido: o.number, estado_flow: FLOW_STATUS_LABEL[live.pago.status].label, n_flow: live.pago.flowOrder, monto_clp: live.pago.amount, medio: flowMedia(live.pago), comision_clp: live.pago.paymentData?.fee ?? null, fecha_pago: live.pago.paymentData?.date ?? null }
              : { pedido: o.number, estado_flow: live.kind === "not_found" ? "no encontrado en Flow" : "no se pudo consultar a Flow" };
        }
      }
      return {
        conexion: { estado: conexion.state, ambiente: flowEnvironment() },
        cobrado_hoy_clp: kpis.today.amount,
        cobrado_7_dias_clp: kpis.week.amount,
        cobrado_30_dias_clp: kpis.month.amount,
        pagos_30_dias: kpis.month.count,
        reembolsado_30_dias_clp: kpis.refunded30,
        pedidos_pendientes_de_pago: kpis.pending,
        tasa_de_pago_30_dias: kpis.created30 ? `${Math.round((kpis.paid30 / kpis.created30) * 100)}% (${kpis.paid30} de ${kpis.created30})` : "sin pedidos",
        total_pedidos_flow: list.total,
        pedidos: list.rows.slice(0, limite ?? 10).map((o) => ({
          numero: o.number,
          fecha: o.created_at,
          pagado: o.paid_at,
          estado: ORDER_STATUS_LABEL[o.status].label,
          cliente: o.guest_name,
          correo: maskEmail(o.guest_email),
          monto_clp: o.payment_amount_clp ?? o.total_clp,
          n_flow: o.payment_id,
          reembolsado_clp: refundedTotal(o.refunds),
          reembolsos: o.refunds.map((r) => ({ monto_clp: r.amount_clp, estado: REFUND_STATUS_LABEL[r.status].label, fecha: r.created_at })),
        })),
        nota: "Reembolsos: solo un superadmin, desde /admin/pagos o el detalle del pedido. El asistente no puede hacerlos.",
        ...(en_vivo ? { en_vivo } : {}),
      };
    },
  }),

  defineRead({
    name: "ver_estado_correo",
    description: "Estado del correo de la tienda: cuenta conectada, canal activo, plantillas activas o desactivadas y textos personalizados.",
    schema: z.object({}),
    run: async () => {
      const [s, token] = await Promise.all([getMailSettings(), getEncryptedRefreshToken()]);
      return {
        cuenta_google: s.googleEmail,
        requiere_reconectar: s.needsReconnect,
        ultimo_error: clip(s.lastError, 200),
        canal_activo: activeTransportKind(s, Boolean(token)) ?? "ninguno (no se envían correos)",
        remitente: s.fromName,
        avisos_de_venta_a: s.notifyEmails.length,
        plantillas: MAIL_TEMPLATE_KEYS.map((k) => ({ clave: k, nombre: MAIL_TEMPLATE_INFO[k].label, cuando: MAIL_TEMPLATE_INFO[k].when, activa: s.enabled[k], texto_personalizado: Boolean(s.overrides[k]) })),
      };
    },
  }),

  defineRead({
    name: "ver_tiktok",
    description: "Resumen de TikTok: si está conectado, cuenta publicitaria, gasto y conversiones de TikTok Ads en 7 días, seguidores y vistas de videos en 7 días.",
    schema: z.object({}),
    run: async () => {
      const t = await getTikTokSummary();
      if (!t.connected) return { conectado: false, nota: "TikTok no está conectado. Se conecta en /admin/canales/tiktok." };
      return { conectado: true, cuenta_publicitaria: t.advertiserName ?? null, gasto_7d: t.spend7d ?? null, conversiones_7d: t.conversions7d ?? null, seguidores: t.followers ?? null, vistas_videos_7d: t.views7d ?? null, panel: "/admin/canales/tiktok" };
    },
  }),

  defineRead({
    name: "listar_log_correos",
    description: "Últimos correos enviados o fallidos (registro), opcionalmente de un pedido o por estado.",
    schema: z.object({
      pedido: z.string().trim().max(40).optional().describe("id o número de pedido"),
      estado: z.enum(["sent", "failed", "skipped", "sending"]).optional(),
      limite: z.number().int().min(1).max(30).optional().describe("Por defecto 15."),
    }),
    run: async ({ pedido, estado, limite }) => {
      const supabase = await createClient();
      let q = supabase.from("mail_log").select("created_at, template_key, order_id, to_email, subject, status, provider, error").order("created_at", { ascending: false }).limit(limite ?? 15);
      if (pedido) {
        const id = await resolveOrderId(pedido);
        if (!id) return { error: `No encontré el pedido "${pedido}".` };
        q = q.eq("order_id", id);
      }
      if (estado) q = q.eq("status", estado);
      const { data } = await q;
      return (data ?? []).map((m) => ({ fecha: m.created_at, plantilla: m.template_key, para: m.to_email.split(",").map((e) => maskEmail(e.trim())).join(", "), asunto: clip(m.subject, 120), estado: m.status, canal: m.provider, error: clip(m.error, 160) }));
    },
  }),
];
