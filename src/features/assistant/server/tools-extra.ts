import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { slugify } from "@/lib/format";
import { initialFormState } from "@/lib/form-state";
import type { Json, OrderStatus } from "@/lib/supabase/database.types";
import { mpConfigured, mpSearchPayments } from "@/lib/payments/mercadopago";
import { IG_CAPTION_MAX, IG_CAROUSEL_MAX } from "@/lib/meta/constants";
import { loadAdminNotifications } from "@/features/admin/notifications";
import { createProduct, deletePromo, saveCollection, setProductPhotos } from "@/features/catalog/actions";
import { adminListCollections } from "@/features/catalog/queries";
import { savePromotion } from "@/features/promotions/actions";
import { adminListPromotions } from "@/features/promotions/queries";
import { chileLocalToIso, isoToChileLocal } from "@/features/promotions/schemas";
import { adminUpdateOrder, bulkSetOrderStatus, refundOrderPayment } from "@/features/orders/actions";
import { getOrderAdmin } from "@/features/orders/queries";
import { ORDER_STATUS_LABEL, ORDER_TRANSITIONS } from "@/features/orders/schemas";
import { refundFlowPayment, syncFlowPayment } from "@/features/payments/actions";
import { refundableAmount } from "@/features/payments/refunds";
import { resetMailTemplate, saveMailProvider, saveMailSender } from "@/features/mail/actions";
import { getMailSettings } from "@/features/mail/settings";
import { MAIL_TEMPLATE_INFO, MAIL_TEMPLATE_KEYS } from "@/features/mail/keys";
import type { MailTemplateKey } from "@/features/mail/types";
import { reorderFaqs, restoreRevision, saveSiteSettings, setSectionWindow } from "@/features/cms/actions";
import { adminLoadContent } from "@/features/cms/queries";
import { SECTION_LABEL, type CmsResult } from "@/features/cms/schemas";
import { saveTrackingSettings } from "@/features/channels/actions";
import { getTrackingSettings, serverApiStatus } from "@/features/channels/queries";
import { publishProductToInstagram } from "@/features/meta/actions";
import { getMetaConnection } from "@/features/meta/server";
import { cancelCalendarPost, deleteCalendarPost, duplicateCalendarPost, retryCalendarPost } from "@/features/calendar/actions";
import { getCalendarPost } from "@/features/calendar/server";
import { KIND_LABEL as CAL_KIND_LABEL, STATUS_LABEL as CAL_STATUS_LABEL, utcToLocal } from "@/features/calendar/shared";
import { deleteSocialPost, setSocialPostProducts, updateSocialPost } from "@/features/social/actions";
import { adminSocialPosts } from "@/features/social/server";
import type { PreviewBlock } from "../types";
import { defineRead, defineWrite, type ExecResult } from "./define";
import { clip, clp, findProducts, imageUrlSchema, isNextRedirect, maskEmail, resolveProduct, toFormData } from "./helpers";
import { resolveOrderId } from "./tools-read";
import { formFields, fromFormState, productCollectionIds, productToForm, validateProductForm } from "./tools-write";

/* Lo que el panel permite y al asistente aún le faltaba: crear promociones automáticas, fotos y duplicado de
   productos, página de colección, reembolsos, notas y estados masivos de pedidos, correo, marca y políticas,
   pixeles, orden de preguntas, programación de secciones, historial, Instagram, calendario, contenido social
   y lecturas (avisos, Mercado Pago, inventario, seguimiento). Cada escritura es una PROPUESTA: al confirmar
   corre la MISMA server action del panel (que vuelve a validar sesión, rol y datos). */

const toExec = (r: CmsResult<unknown>): ExecResult => ({ ok: r.ok, message: r.message, details: !r.ok && r.fieldErrors ? (r.fieldErrors as Json) : undefined });
const okMsg = (r: { ok: boolean; message: string }): ExecResult => ({ ok: r.ok, message: r.message });
const yesNo = (b: boolean) => (b ? "Sí" : "No");
const fmtCl = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" }) : "—");
type Row = { label: string; before?: string | null; after: string };
/** Filas antes/después solo de lo que cambia. */
function diffRows(pairs: Array<[string, string, string]>): Row[] {
  return pairs.filter(([, b, a]) => b !== a).map(([label, before, after]) => ({ label, before: before || "—", after: after || "—" }));
}
/** "2026-12-31" → inicio/fin de ese día en Chile; "2026-12-31T20:00" → esa hora de Chile. */
const clDateArg = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, "AAAA-MM-DD o AAAA-MM-DDTHH:MM (hora Chile)");
const clToIso = (v: string, endOfDay: boolean) => chileLocalToIso(v.includes("T") ? v : `${v}T${endOfDay ? "23:59:59" : "00:00"}`);
const kindEnum = z.enum(["sol", "optico", "lectura"]);

/* ================================== lecturas ================================== */

export const extraReadTools = [
  defineRead({
    name: "ver_avisos",
    description: "Avisos de la campana del panel (últimos 14 días): pedidos nuevos, pagos recibidos, pagos por revisar, cancelaciones y productos con poco stock.",
    schema: z.object({}),
    run: async () => {
      const list = await loadAdminNotifications();
      return { total: list.length, avisos: list.map((n) => ({ tipo: n.kind, titulo: n.title, detalle: n.detail, fecha: n.at ? fmtCl(n.at) : null, enlace: n.href })) };
    },
  }),
  defineRead({
    name: "ver_pagos_mercadopago",
    description: "Pagos de Mercado Pago (como /admin/mercadopago): id, fecha, estado, monto, medio, cuotas y pedido asociado. Solo lectura.",
    schema: z.object({
      dias: z.number().int().min(1).max(180).optional().describe("Por defecto 30."),
      estado: z.enum(["approved", "pending", "in_process", "rejected", "cancelled", "refunded", "charged_back"]).optional(),
      limite: z.number().int().min(1).max(50).optional().describe("Por defecto 20."),
    }),
    run: async ({ dias, estado, limite }) => {
      if (!mpConfigured()) return { conectado: false, nota: "Mercado Pago no está conectado: los clientes pagan con Flow (Webpay)." };
      const r = await mpSearchPayments({ limit: limite ?? 20, days: dias ?? 30, status: estado });
      if (!r) return { error: "No se pudo consultar Mercado Pago. Intenta más tarde." };
      return {
        conectado: true,
        total: r.total,
        pagos: r.results.map((p) => ({
          id: p.id,
          fecha: fmtCl(p.date_created),
          estado: p.status,
          detalle: p.status_detail,
          monto: clp(p.transaction_amount),
          neto_recibido: clp(p.transaction_details?.net_received_amount),
          medio: p.payment_method_id ?? null,
          cuotas: p.installments ?? null,
          pagador: maskEmail(p.payer?.email),
          pedido_id: p.external_reference,
        })),
        panel: "/admin/mercadopago",
      };
    },
  }),
  defineRead({
    name: "ver_inventario",
    description: "Inventario: productos agotados y con poco stock (visibles y ocultos), para reponer.",
    schema: z.object({
      umbral: z.number().int().min(0).max(100).optional().describe("Stock máximo para considerarlo bajo. Por defecto 2."),
      solo_visibles: z.boolean().optional(),
    }),
    run: async ({ umbral, solo_visibles }) => {
      const r = await findProducts({ filter: { stock_maximo: umbral ?? 2, visibilidad: solo_visibles ? "visibles" : "todos" }, limit: 100 });
      const rows = r.items.map((p) => ({ sku: p.sku, nombre: p.name, stock: p.stock, visible: p.active }));
      return { umbral: umbral ?? 2, total: r.total, agotados: rows.filter((p) => p.stock === 0), poco_stock: rows.filter((p) => p.stock > 0), nota: "El stock se cambia con actualizar_stock." };
    },
  }),
  defineRead({
    name: "ver_seguimiento",
    description: "Pixeles y verificaciones del sitio (Canales y seguimiento): ID del pixel de Meta, Google Analytics 4, pixel de TikTok, códigos de verificación de dominio y si las APIs de servidor están configuradas.",
    schema: z.object({}),
    run: async () => {
      const t = await getTrackingSettings();
      const api = serverApiStatus();
      return {
        pixel_meta: t.meta_pixel_id || null,
        google_analytics_4: t.ga4_id || null,
        pixel_tiktok: t.tiktok_pixel_id || null,
        verificacion_meta: t.meta_domain_verification || null,
        verificacion_google: t.google_site_verification || null,
        verificacion_tiktok: t.tiktok_site_verification || null,
        codigo_prueba_meta: t.meta_test_event_code || null,
        codigo_prueba_tiktok: t.tiktok_test_event_code || null,
        api_conversiones_meta: api.metaCapi,
        api_eventos_tiktok: api.tiktokEvents,
        panel: "/admin/canales",
      };
    },
  }),
  defineRead({
    name: "ver_historial_contenido",
    description: "Últimas versiones guardadas del contenido del sitio (secciones, menús, preguntas y ajustes) para recuperar algo con restaurar_version.",
    schema: z.object({ limite: z.number().int().min(1).max(60).optional() }),
    run: async ({ limite }) => {
      const c = await adminLoadContent("home");
      return { versiones: c.revisions.slice(0, limite ?? 20).map((r) => ({ id: r.id, tipo: r.entity, elemento: r.entity_id, nota: r.note, fecha: fmtCl(r.created_at), autor: maskEmail(r.author) })) };
    },
  }),
];

/* ============================ promociones y descuentos ============================ */

const crearPromocion = defineWrite({
  name: "crear_promocion",
  description:
    "PROPONE crear una promoción automática (sin código): 'lleva_paga' (2x1, 3x2…: lleva N y X gratis) o 'porcentaje' (% de descuento automático). Alcance: toda la tienda, colecciones (slugs) o tipos (sol, optico, lectura). Fechas en hora Chile. Queda inactiva salvo activa=true. El usuario debe confirmar.",
  schema: z.object({
    nombre: z.string().trim().min(2).max(80),
    etiqueta: z.string().trim().min(1).max(40).describe("Lo que ve el cliente, p. ej. '2x1' o '20% OFF'."),
    tipo: z.enum(["lleva_paga", "porcentaje"]),
    lleva: z.number().int().min(2).max(10).optional().describe("Solo lleva_paga. Por defecto 2."),
    gratis: z.number().int().min(1).max(9).optional().describe("Solo lleva_paga. Por defecto 1."),
    porcentaje: z.number().int().min(1).max(90).optional().describe("Solo porcentaje."),
    colecciones: z.array(z.string().trim().max(64)).max(50).optional().describe("Slugs. Si se indica, aplica solo a esas colecciones."),
    tipos: z.array(kindEnum).max(3).optional().describe("Si se indica, aplica solo a esos tipos."),
    comienza: clDateArg.optional().describe("Por defecto ahora."),
    termina: clDateArg.optional().describe("Omitir = sin término."),
    combinable_con_codigos: z.boolean().optional(),
    prioridad: z.number().int().min(-100).max(100).optional(),
    activa: z.boolean().optional().describe("Por defecto false."),
  }),
  payload: z.object({ fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).nullable()) }),
  prepare: async (a) => {
    if (a.colecciones?.length && a.tipos?.length) return { error: "Elige colecciones o tipos, no ambos." };
    if (a.tipo === "porcentaje" && !a.porcentaje) return { error: "Indica el porcentaje de descuento." };
    const lleva = a.lleva ?? 2;
    const gratis = a.gratis ?? 1;
    if (a.tipo === "lleva_paga" && gratis >= lleva) return { error: "Las unidades gratis deben ser menos que las que se llevan." };
    let collectionIds: string[] = [];
    let colNames: string[] = [];
    if (a.colecciones?.length) {
      const cols = await adminListCollections();
      const missing = a.colecciones.filter((s) => !cols.some((c) => c.slug === s.toLowerCase()));
      if (missing.length) return { error: `No existen las colecciones: ${missing.join(", ")}.` };
      const picked = cols.filter((c) => a.colecciones?.some((s) => s.toLowerCase() === c.slug));
      collectionIds = picked.map((c) => c.id);
      colNames = picked.map((c) => c.name);
    }
    const starts = a.comienza ? clToIso(a.comienza, false) : new Date().toISOString();
    const ends = a.termina ? clToIso(a.termina, true) : null;
    if (!starts || (a.termina && !ends)) return { error: "Fecha inválida." };
    if (ends && Date.parse(ends) <= Date.parse(starts)) return { error: "La fecha de término debe ser posterior al inicio." };
    const existing = await adminListPromotions();
    if (existing.some((p) => p.name.toLowerCase() === a.nombre.toLowerCase())) return { error: `Ya existe una promoción "${a.nombre}". Edítala con editar_promocion.` };
    const appliesTo = collectionIds.length ? "collections" : a.tipos?.length ? "kinds" : "all";
    const type = a.tipo === "lleva_paga" ? "buy_x_get_y" : "percent_collection";
    const fields = {
      name: a.nombre,
      label: a.etiqueta,
      type,
      buy_qty: lleva,
      free_qty: gratis,
      percent: a.tipo === "porcentaje" ? (a.porcentaje ?? null) : null,
      starts_at: isoToChileLocal(starts),
      ends_at: ends ? isoToChileLocal(ends) : null,
      applies_to: appliesTo,
      collection_ids: collectionIds,
      kinds: appliesTo === "kinds" ? (a.tipos ?? []) : [],
      combinable_with_codes: a.combinable_con_codigos ?? false,
      priority: a.prioridad ?? 0,
      active: a.activa ?? false,
    };
    const alcance = appliesTo === "collections" ? `Colecciones: ${colNames.join(", ")}` : appliesTo === "kinds" ? `Tipos: ${(a.tipos ?? []).join(", ")}` : "Toda la tienda";
    const preview: PreviewBlock[] = [
      {
        kind: "fields",
        rows: [
          { label: "Nombre", after: a.nombre },
          { label: "Etiqueta", after: a.etiqueta },
          { label: "Regla", after: a.tipo === "lleva_paga" ? `Lleva ${lleva}, ${gratis} gratis (las más baratas)` : `${a.porcentaje}% de descuento` },
          { label: "Aplica a", after: alcance },
          { label: "Comienza", after: fmtCl(starts) },
          { label: "Termina", after: ends ? fmtCl(ends) : "Sin término" },
          { label: "Se suma a códigos", after: yesNo(fields.combinable_with_codes) },
          { label: "Activa", after: yesNo(fields.active) },
        ],
      },
    ];
    if (fields.active) preview.push({ kind: "note", tone: "warn", text: "Se aplica en el carro y checkout de la tienda apenas empiece." });
    return { summary: `Crear la promoción ${a.etiqueta} (${a.nombre})`, preview, payload: { fields } };
  },
  execute: async ({ fields }) => fromFormState(await savePromotion(initialFormState, toFormData(fields)), `Promoción "${String(fields.name)}" creada.`),
});

const alcancePromocion = defineWrite({
  name: "cambiar_alcance_promocion",
  description: "PROPONE cambiar a qué productos aplica una promoción automática existente: toda la tienda, ciertas colecciones (slugs) o ciertos tipos. Usa ver_promociones para el id. El usuario debe confirmar.",
  schema: z.object({
    promocion: z.string().trim().min(1).max(100).describe("id, nombre o etiqueta"),
    aplica_a: z.enum(["todo", "colecciones", "tipos"]),
    colecciones: z.array(z.string().trim().max(64)).max(50).optional(),
    tipos: z.array(kindEnum).max(3).optional(),
  }),
  payload: z.object({ id: z.string().uuid(), updated_at: z.string(), applies_to: z.enum(["all", "collections", "kinds"]), collection_ids: z.array(z.string().uuid()), kinds: z.array(kindEnum) }),
  prepare: async (a) => {
    const all = await adminListPromotions();
    const r = a.promocion.toLowerCase();
    const hits = all.filter((p) => p.id === a.promocion || p.name.toLowerCase() === r || p.label.toLowerCase() === r);
    if (hits.length > 1) return { error: `Hay varias promociones "${a.promocion}". Usa el id (ver_promociones).` };
    const p = hits[0];
    if (!p) return { error: `No encontré la promoción "${a.promocion}".` };
    const cols = await adminListCollections();
    const nameOf = (id: string) => cols.find((c) => c.id === id)?.name ?? id;
    let collectionIds: string[] = [];
    if (a.aplica_a === "colecciones") {
      if (!a.colecciones?.length) return { error: "Indica las colecciones." };
      const missing = a.colecciones.filter((s) => !cols.some((c) => c.slug === s.toLowerCase()));
      if (missing.length) return { error: `No existen las colecciones: ${missing.join(", ")}.` };
      collectionIds = cols.filter((c) => a.colecciones?.some((s) => s.toLowerCase() === c.slug)).map((c) => c.id);
    }
    if (a.aplica_a === "tipos" && !a.tipos?.length) return { error: "Indica los tipos (sol, optico, lectura)." };
    const applies: "all" | "collections" | "kinds" = a.aplica_a === "colecciones" ? "collections" : a.aplica_a === "tipos" ? "kinds" : "all";
    const kinds = applies === "kinds" ? (a.tipos ?? []) : [];
    const describe = (ap: string, ids: string[], ks: string[]) => (ap === "collections" ? `Colecciones: ${ids.map(nameOf).join(", ")}` : ap === "kinds" ? `Tipos: ${ks.join(", ")}` : "Toda la tienda");
    const before = describe(p.applies_to, p.collection_ids, p.kinds);
    const after = describe(applies, collectionIds, kinds);
    if (before === after) return { error: "No hay cambios." };
    return {
      summary: `Cambiar a qué aplica la promoción ${p.label}`,
      preview: [{ kind: "fields", rows: [{ label: "Aplica a", before, after }] }],
      payload: { id: p.id, updated_at: p.updated_at, applies_to: applies, collection_ids: collectionIds, kinds },
    };
  },
  execute: async (x) => {
    const p = (await adminListPromotions()).find((y) => y.id === x.id);
    if (!p) return { ok: false, message: "La promoción ya no existe." };
    if (p.updated_at !== x.updated_at) return { ok: false, message: "La promoción cambió desde la propuesta. Pide una propuesta nueva." };
    const fd = toFormData({
      id: p.id, name: p.name, label: p.label, type: p.type, buy_qty: p.buy_qty, free_qty: p.free_qty, percent: p.percent,
      starts_at: isoToChileLocal(p.starts_at), ends_at: p.ends_at ? isoToChileLocal(p.ends_at) : null, applies_to: x.applies_to,
      collection_ids: x.collection_ids, kinds: x.kinds, combinable_with_codes: p.combinable_with_codes, priority: p.priority, active: p.active,
    });
    return fromFormState(await savePromotion(initialFormState, fd), `Promoción ${p.label} actualizada.`);
  },
});

const eliminarDescuento = defineWrite({
  name: "eliminar_descuento",
  description: "PROPONE borrar para siempre un código de descuento (como el botón Eliminar de /admin/descuentos). Si solo quiere pausarlo, usa desactivar_descuento. El usuario debe confirmar.",
  schema: z.object({ codigo: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "3 a 20 letras o números") }),
  payload: z.object({ code: z.string() }),
  prepare: async ({ codigo }) => {
    const supabase = await createClient();
    const { data } = await supabase.from("promo_codes").select("code, discount_pct, active").eq("code", codigo).maybeSingle();
    if (!data) return { error: `No existe el código ${codigo}.` };
    return {
      summary: `Borrar el código ${data.code}`,
      preview: [{ kind: "fields", rows: [{ label: "Código", after: `${data.code} · ${data.discount_pct}% · ${data.active ? "activo" : "inactivo"}` }] }, { kind: "note", tone: "warn", text: "Se borra para siempre: los clientes ya no podrán usarlo. Para pausarlo es mejor desactivarlo." }],
      payload: { code: data.code },
    };
  },
  execute: async ({ code }) => {
    await deletePromo(code);
    const supabase = await createClient();
    const { data } = await supabase.from("promo_codes").select("code").eq("code", code).maybeSingle();
    return data ? { ok: false, message: "No se pudo borrar el código." } : { ok: true, message: `Código ${code} borrado.` };
  },
});

/* ================================ colecciones ================================ */

const editarColeccionPagina = defineWrite({
  name: "editar_pagina_coleccion",
  description: "PROPONE cambiar la página de una colección (/coleccion/…): texto de introducción, foto de portada (banner, adjunto del chat) y título/descripción para Google. Nombre, tarjeta, etiqueta y orden se cambian con cambiar_banner. Texto vacío lo quita. El usuario debe confirmar.",
  schema: z.object({
    coleccion: z.string().trim().min(1).max(64).describe("slug o id"),
    introduccion: z.string().trim().max(2000).optional(),
    banner: z.union([imageUrlSchema, z.literal("")]).optional().describe("URL de un adjunto del chat; vacío lo quita."),
    titulo_google: z.string().trim().max(120).optional(),
    descripcion_google: z.string().trim().max(320).optional(),
  }),
  payload: z.object({ id: z.string().uuid(), updatedAt: z.string(), fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])) }),
  prepare: async (a) => {
    const cols = await adminListCollections();
    const c = cols.find((x) => x.slug === a.coleccion.toLowerCase() || x.id === a.coleccion);
    if (!c) return { error: `No existe la colección "${a.coleccion}". Colecciones: ${cols.map((x) => x.slug).join(", ")}.` };
    const next = {
      intro: a.introduccion ?? c.intro ?? "",
      banner_url: a.banner ?? c.banner_url ?? "",
      seo_title: a.titulo_google ?? c.seo_title ?? "",
      seo_description: a.descripcion_google ?? c.seo_description ?? "",
    };
    const rows = diffRows([
      ["Introducción", clip(c.intro, 200) ?? "", clip(next.intro, 200) ?? ""],
      ["Foto de portada", c.banner_url ?? "", next.banner_url],
      ["Título en Google", c.seo_title ?? "", next.seo_title],
      ["Descripción en Google", c.seo_description ?? "", next.seo_description],
    ]);
    if (!rows.length) return { error: "No hay cambios." };
    const preview: PreviewBlock[] = [{ kind: "fields", title: c.name, rows }];
    if (a.banner) preview.push({ kind: "images", title: "Foto de portada nueva", urls: [a.banner] });
    const fields = { id: c.id, slug: c.slug, name: c.name, tagline: c.tagline ?? "", description: c.description ?? "", image_url: c.image_url ?? "", badge: c.badge ?? "", sort: c.sort, active: c.active, ...next };
    return { summary: `Editar la página de la colección "${c.name}"`, preview, payload: { id: c.id, updatedAt: c.updated_at, fields } };
  },
  execute: async ({ id, updatedAt, fields }) => {
    const cur = (await adminListCollections()).find((c) => c.id === id);
    if (!cur) return { ok: false, message: "La colección ya no existe." };
    if (cur.updated_at !== updatedAt) return { ok: false, message: "La colección cambió desde la propuesta. Pide una propuesta nueva." };
    return fromFormState(await saveCollection(initialFormState, toFormData(fields)), "Página de la colección guardada.");
  },
});

/* ================================= productos ================================= */

const ordenarFotos = defineWrite({
  name: "ordenar_fotos_producto",
  description: "PROPONE reordenar o quitar fotos de un producto (como la galería del editor). Las posiciones salen de ver_producto (1 = principal). Para agregar fotos nuevas usa editar_producto. El usuario debe confirmar.",
  schema: z.object({
    producto: z.string().trim().min(1).max(100).describe("id, SKU o slug"),
    orden: z.array(z.number().int().min(1).max(41)).max(41).optional().describe("Posiciones actuales en el orden nuevo (la primera queda como principal). Omitidas = mantienen su orden al final."),
    quitar: z.array(z.number().int().min(1).max(41)).max(40).optional().describe("Posiciones a quitar."),
  }),
  payload: z.object({ id: z.string().uuid(), slug: z.string(), before: z.array(z.string()), urls: z.array(z.string()).min(1) }),
  prepare: async (a) => {
    const p = await resolveProduct(a.producto);
    if (!p) return { error: `No encontré el producto "${a.producto}".` };
    const photos = [p.image_url, ...p.gallery_images].filter((u): u is string => Boolean(u));
    if (!photos.length) return { error: "El producto no tiene fotos." };
    const n = photos.length;
    const bad = [...(a.orden ?? []), ...(a.quitar ?? [])].filter((x) => x > n);
    if (bad.length) return { error: `El producto tiene ${n} foto(s); no existe la posición ${bad[0]}.` };
    const drop = new Set(a.quitar ?? []);
    const first = [...new Set(a.orden ?? [])].filter((x) => !drop.has(x));
    const rest = photos.map((_, i) => i + 1).filter((x) => !drop.has(x) && !first.includes(x));
    const urls = [...first, ...rest].map((x) => photos[x - 1]);
    if (!urls.length) return { error: "Debe quedar al menos una foto." };
    if (JSON.stringify(urls) === JSON.stringify(photos)) return { error: "No hay cambios." };
    const preview: PreviewBlock[] = [
      { kind: "images", title: "Antes", urls: photos },
      { kind: "images", title: "Después (la primera es la principal)", urls },
    ];
    if (drop.size) preview.push({ kind: "note", tone: "warn", text: `Se quitan ${drop.size} foto(s) del producto.` });
    return { summary: `Fotos de "${p.name}" (${p.sku})`, preview, payload: { id: p.id, slug: p.slug, before: photos, urls } };
  },
  execute: async ({ id, before, urls }) => {
    const p = await resolveProduct(id);
    if (!p) return { ok: false, message: "El producto ya no existe." };
    const cur = [p.image_url, ...p.gallery_images].filter((u): u is string => Boolean(u));
    if (JSON.stringify(cur) !== JSON.stringify(before)) return { ok: false, message: "Las fotos cambiaron desde la propuesta. Pide una propuesta nueva." };
    return fromFormState(await setProductPhotos(id, urls), "Fotos guardadas.");
  },
});

const duplicarProducto = defineWrite({
  name: "duplicar_producto",
  description: "PROPONE duplicar un producto (fotos, descripción, precio, opciones y colecciones) con SKU y nombre nuevos, p. ej. para otro color. Queda oculto y con stock 0 salvo que se indique. Después se ajusta con editar_producto. El usuario debe confirmar.",
  schema: z.object({
    producto: z.string().trim().min(1).max(100).describe("id, SKU o slug del original"),
    nuevo_sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{0,39}$/, "SKU: letras, números, punto o guion"),
    nuevo_nombre: z.string().trim().min(1).max(160).optional().describe("Por defecto el mismo nombre."),
    color: z.string().trim().max(60).optional(),
    stock: z.number().int().min(0).max(99_999).optional(),
    visible: z.boolean().optional(),
  }),
  payload: z.object({ sourceId: z.string().uuid(), fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).nullable()) }),
  prepare: async (a) => {
    const p = await resolveProduct(a.producto);
    if (!p) return { error: `No encontré el producto "${a.producto}".` };
    if (await resolveProduct(a.nuevo_sku)) return { error: `Ya existe un producto con SKU ${a.nuevo_sku}.` };
    const form = productToForm(p, await productCollectionIds(p.id));
    const name = a.nuevo_nombre ?? p.name;
    const colorLabel = a.color ?? p.color_label ?? "";
    let slug = slugify(`${name} ${colorLabel}`.trim()) || slugify(a.nuevo_sku);
    if (slug === p.slug || (await resolveProduct(slug))) slug = slugify(`${slug}-${a.nuevo_sku}`);
    const next = { ...form, sku: a.nuevo_sku, slug, name, color_label: colorLabel, stock: a.stock ?? 0, active: a.visible ?? false, featured: false };
    const invalid = validateProductForm(next);
    if (invalid) return { error: `Datos inválidos: ${invalid}` };
    const fields = { ...formFields(next), options: JSON.stringify(p.options ?? []), lens_info: p.lens_info ?? "", option_preset_id: p.option_preset_id ?? "" };
    const photos = [next.image_url, ...next.gallery_images.split("\n")].filter(Boolean);
    return {
      summary: `Duplicar "${p.name}" como ${a.nuevo_sku}`,
      preview: [
        { kind: "fields", rows: [
          { label: "Nombre", before: p.name, after: name },
          { label: "SKU", before: p.sku, after: a.nuevo_sku },
          { label: "Dirección", after: `/lentes/${slug}` },
          { label: "Color", before: p.color_label || "—", after: colorLabel || "—" },
          { label: "Precio", after: clp(next.price_clp) },
          { label: "Stock", after: String(next.stock) },
          { label: "Visible", after: yesNo(next.active) },
          { label: "Fotos", after: String(photos.length) },
        ] },
        ...(photos.length ? [{ kind: "images" as const, title: "Fotos copiadas", urls: photos.slice(0, 6) }] : []),
      ],
      payload: { sourceId: p.id, fields: { ...fields, active: next.active, featured: false } },
    };
  },
  execute: async ({ fields }) => {
    try {
      const r = await createProduct(initialFormState, toFormData(fields));
      return fromFormState(r, "Producto duplicado.");
    } catch (e) {
      // createProduct redirige a la ficha al terminar bien.
      if (!isNextRedirect(e)) throw e;
      const created = await resolveProduct(String(fields.sku));
      return { ok: true, message: `Producto ${String(fields.sku)} creado${fields.active ? "" : " (oculto)"}.`, details: { id: created?.id ?? null, admin: created ? `/admin/productos/${created.id}` : null } };
    }
  },
});

/* ================================== pedidos ================================== */

async function loadOrder(ref: string) {
  const id = await resolveOrderId(ref);
  return id ? getOrderAdmin(id) : null;
}

const reembolsarPedido = defineWrite({
  name: "reembolsar_pedido",
  superadminOnly: true,
  description:
    "PROPONE devolver dinero de un pedido pagado (solo superadmin). Flow: total o parcial (monto en CLP). Mercado Pago: total o parcial. Mueve dinero real y no se puede deshacer: usa solo si el usuario lo pide explícitamente con pedido y monto. El usuario debe confirmar.",
  schema: z.object({
    pedido: z.string().trim().min(1).max(40).describe("id o número"),
    monto: z.number().int().positive().max(100_000_000).optional().describe("CLP. Omitir = todo lo que queda por devolver."),
  }),
  payload: z.object({ id: z.string().uuid(), number: z.number().int(), method: z.enum(["flow", "mercadopago"]), amount: z.number().int().positive(), total: z.boolean() }),
  prepare: async (a) => {
    const d = await loadOrder(a.pedido);
    if (!d) return { error: `No encontré el pedido "${a.pedido}".` };
    const o = d.order;
    if (!o.paid_at || !o.payment_method) return { error: `El pedido #${o.number} no tiene un pago confirmado.` };
    const paid = o.payment_amount_clp ?? o.total_clp;
    let max = paid;
    if (o.payment_method === "flow") {
      const supabase = await createClient();
      const { data: refunds } = await supabase.from("order_refunds").select("status, amount_clp").eq("order_id", o.id);
      max = refundableAmount(paid, refunds ?? []);
    }
    if (max <= 0) return { error: `El pedido #${o.number} ya no tiene saldo por reembolsar.` };
    const amount = a.monto ?? max;
    if (amount > max) return { error: `El monto supera lo que queda por reembolsar (máximo ${clp(max)}).` };
    const via = o.payment_method === "flow" ? "Flow" : "Mercado Pago";
    return {
      summary: `Reembolsar ${clp(amount)} del pedido #${o.number} (${via})`,
      preview: [
        { kind: "fields", rows: [
          { label: "Pedido", after: `#${o.number} · ${o.guest_name} · ${o.guest_email}` },
          { label: "Pagado", after: clp(paid) },
          { label: "Monto a devolver", after: clp(amount) },
          { label: "Medio", after: via },
        ] },
        { kind: "note", tone: "warn", text: `Se devuelve dinero real al cliente por ${via}. No se puede deshacer. Revisa el monto antes de confirmar.` },
        ...(o.payment_method === "flow" ? [{ kind: "note" as const, tone: "info" as const, text: "Flow le escribirá al cliente para depositarle; el estado se actualiza solo." }] : []),
      ],
      payload: { id: o.id, number: o.number, method: o.payment_method, amount, total: amount >= paid },
    };
  },
  execute: async (p) => {
    if (p.method === "flow") return fromFormState(await refundFlowPayment(p.id, p.amount), `Reembolso solicitado a Flow (pedido #${p.number}).`);
    return fromFormState(await refundOrderPayment(p.id, p.total ? undefined : p.amount), `Reembolso solicitado a Mercado Pago (pedido #${p.number}).`);
  },
});

const sincronizarPagoFlow = defineWrite({
  name: "sincronizar_pago_flow",
  description: "PROPONE sincronizar un pedido con Flow (como el botón Sincronizar): si Flow ya lo cobró, el pedido pasa a pagado; también refresca reembolsos en curso. El usuario debe confirmar.",
  schema: z.object({ pedido: z.string().trim().min(1).max(40).describe("id o número") }),
  payload: z.object({ id: z.string().uuid(), number: z.number().int() }),
  prepare: async ({ pedido }) => {
    const d = await loadOrder(pedido);
    if (!d) return { error: `No encontré el pedido "${pedido}".` };
    if (d.order.payment_method !== "flow") return { error: `El pedido #${d.order.number} no se cobró con Flow.` };
    return {
      summary: `Sincronizar el pedido #${d.order.number} con Flow`,
      preview: [{ kind: "fields", rows: [{ label: "Pedido", after: `#${d.order.number} · ${ORDER_STATUS_LABEL[d.order.status].label} · ${clp(d.order.total_clp)}` }] }, { kind: "note", tone: "info", text: "Si Flow confirma el pago, el pedido queda pagado y se envían los correos de pago." }],
      payload: { id: d.order.id, number: d.order.number },
    };
  },
  execute: async ({ id, number }) => fromFormState(await syncFlowPayment(id), `Pedido #${number} sincronizado.`),
});

const notaPedido = defineWrite({
  name: "nota_pedido",
  description: "PROPONE guardar la nota interna y/o el número de seguimiento de un pedido sin cambiar su estado (no se envía correo). Texto vacío lo borra. El usuario debe confirmar.",
  schema: z.object({
    pedido: z.string().trim().min(1).max(40).describe("id o número"),
    nota: z.string().trim().max(500).optional(),
    seguimiento: z.string().trim().max(120).optional(),
  }),
  payload: z.object({ id: z.string().uuid(), number: z.number().int(), status: z.string(), admin_notes: z.string(), tracking: z.string() }),
  prepare: async (a) => {
    if (a.nota === undefined && a.seguimiento === undefined) return { error: "Indica la nota o el número de seguimiento." };
    const d = await loadOrder(a.pedido);
    if (!d) return { error: `No encontré el pedido "${a.pedido}".` };
    const o = d.order;
    const notes = a.nota ?? o.admin_notes ?? "";
    const tracking = a.seguimiento ?? o.tracking ?? "";
    const rows = diffRows([["Nota interna", o.admin_notes ?? "", notes], ["Seguimiento", o.tracking ?? "", tracking]]);
    if (!rows.length) return { error: "No hay cambios." };
    return { summary: `Pedido #${o.number}: nota / seguimiento`, preview: [{ kind: "fields", rows }, { kind: "note", tone: "info", text: "No cambia el estado ni envía correos." }], payload: { id: o.id, number: o.number, status: o.status, admin_notes: notes, tracking } };
  },
  execute: async (p) => {
    const d = await getOrderAdmin(p.id);
    if (!d) return { ok: false, message: "Pedido no encontrado." };
    if (d.order.status !== p.status) return { ok: false, message: "El pedido cambió de estado desde la propuesta. Pide una propuesta nueva." };
    return fromFormState(await adminUpdateOrder(initialFormState, toFormData({ id: p.id, status: d.order.status, admin_notes: p.admin_notes, tracking: p.tracking })), `Pedido #${p.number} actualizado.`);
  },
});

const BULK_TARGETS = ["preparing", "shipped", "delivered"] as const;

const estadoPedidos = defineWrite({
  name: "cambiar_estado_pedidos",
  description: "PROPONE pasar varios pedidos a la vez a Preparando, Enviado o Entregado (como la acción masiva de /admin/pedidos; máx. 100). Los que no pueden pasar a ese estado se saltan. Envía el correo de cada cambio. El usuario debe confirmar.",
  schema: z.object({ pedidos: z.array(z.string().trim().min(1).max(40)).min(1).max(100).describe("Números o ids"), estado: z.enum(BULK_TARGETS) }),
  payload: z.object({ ids: z.array(z.string().uuid()).min(1).max(100), to: z.enum(BULK_TARGETS) }),
  prepare: async ({ pedidos, estado }) => {
    const ids: string[] = [];
    const missing: string[] = [];
    for (const ref of [...new Set(pedidos)]) {
      const id = await resolveOrderId(ref);
      if (id) ids.push(id);
      else missing.push(ref);
    }
    if (missing.length) return { error: `No encontré los pedidos: ${missing.join(", ")}.` };
    const supabase = await createClient();
    const { data } = await supabase.from("orders").select("id, number, status, guest_name").in("id", ids);
    const rows = (data ?? []).sort((x, y) => x.number - y.number);
    const ok = rows.filter((r) => ORDER_TRANSITIONS[r.status as OrderStatus].includes(estado));
    if (!ok.length) return { error: `Ninguno de esos pedidos puede pasar a ${ORDER_STATUS_LABEL[estado].label}.` };
    const skipped = rows.length - ok.length;
    return {
      summary: `${ok.length} pedido(s) → ${ORDER_STATUS_LABEL[estado].label}`,
      preview: [
        { kind: "table", columns: ["Pedido", "Cliente", "Estado", "Nuevo estado"], rows: rows.map((r) => [`#${r.number}`, r.guest_name, ORDER_STATUS_LABEL[r.status as OrderStatus].label, ok.includes(r) ? ORDER_STATUS_LABEL[estado].label : "(se salta)"]) },
        { kind: "note", tone: "info", text: `Se envía el correo de "${ORDER_STATUS_LABEL[estado].label}" a cada cliente.${skipped ? ` ${skipped} pedido(s) se saltan porque su estado no lo permite.` : ""}` },
      ],
      payload: { ids: ok.map((r) => r.id), to: estado },
    };
  },
  execute: async ({ ids, to }) => {
    const r = await bulkSetOrderStatus(ids, to);
    return { ok: r.status === "success", message: r.message };
  },
});

/* =================================== correo =================================== */

const emailItem = z.string().trim().toLowerCase().email().max(254);

const configurarCorreo = defineWrite({
  name: "configurar_correo",
  description: "PROPONE cambiar la configuración del correo (/admin/correo): nombre del remitente, correo para respuestas, a quiénes llega el aviso de venta (máx. 10) y si los correos al cliente salen por Gmail o Klaviyo. Conectar la cuenta de Google se hace con un clic en /admin/correo. El usuario debe confirmar.",
  schema: z.object({
    remitente: z.string().trim().min(2).max(80).optional(),
    responder_a: z.union([emailItem, z.literal("")]).optional().describe("Vacío lo quita."),
    avisos_de_venta: z.array(emailItem).max(10).optional().describe("Lista completa de destinatarios (reemplaza la actual)."),
    proveedor: z.enum(["gmail", "klaviyo"]).optional(),
  }),
  payload: z.object({ sender: z.object({ from_name: z.string(), reply_to: z.string(), notify_emails: z.string() }).nullable(), provider: z.enum(["gmail", "klaviyo"]).nullable() }),
  prepare: async (a) => {
    const s = await getMailSettings();
    const sender = { from_name: a.remitente ?? s.fromName, reply_to: a.responder_a ?? s.replyTo ?? "", notify: a.avisos_de_venta ?? s.notifyEmails };
    const rows = diffRows([
      ["Remitente", s.fromName, sender.from_name],
      ["Responder a", s.replyTo ?? "", sender.reply_to],
      ["Avisos de venta a", s.notifyEmails.join(", "), sender.notify.join(", ")],
      ["Envío al cliente por", s.provider, a.proveedor ?? s.provider],
    ]);
    if (!rows.length) return { error: "No hay cambios." };
    const senderChanged = rows.some((r) => r.label !== "Envío al cliente por");
    const providerChanged = a.proveedor !== undefined && a.proveedor !== s.provider;
    const preview: PreviewBlock[] = [{ kind: "fields", rows }];
    if (providerChanged && a.proveedor === "klaviyo") preview.push({ kind: "note", tone: "warn", text: "Los correos al cliente saldrán por Klaviyo (con respaldo Gmail). Revisa que Klaviyo esté configurado en /admin/correo." });
    return {
      summary: "Cambiar la configuración del correo",
      preview,
      payload: { sender: senderChanged ? { from_name: sender.from_name, reply_to: sender.reply_to, notify_emails: sender.notify.join(", ") } : null, provider: providerChanged ? (a.proveedor ?? null) : null },
    };
  },
  execute: async ({ sender, provider }) => {
    if (sender) {
      const r = await saveMailSender(initialFormState, toFormData(sender));
      if (r.status !== "success") return fromFormState(r, "");
    }
    if (provider) return fromFormState(await saveMailProvider(initialFormState, toFormData({ provider })), "Proveedor de correo guardado.");
    return { ok: true, message: "Configuración del correo guardada." };
  },
});

const templateEnum = z.enum(MAIL_TEMPLATE_KEYS as [MailTemplateKey, ...MailTemplateKey[]]);

const restaurarPlantilla = defineWrite({
  name: "restaurar_plantilla_correo",
  description: "PROPONE volver al texto por defecto (asunto, título e introducción) de una plantilla de correo. El usuario debe confirmar.",
  schema: z.object({ plantilla: templateEnum }),
  payload: z.object({ key: templateEnum }),
  prepare: async ({ plantilla }) => {
    const s = await getMailSettings();
    if (!s.overrides[plantilla]) return { error: "Esa plantilla ya usa el texto por defecto." };
    return { summary: `Restaurar el texto de "${MAIL_TEMPLATE_INFO[plantilla].label}"`, preview: [{ kind: "note", tone: "info", text: "Se borran los textos personalizados de esta plantilla." }], payload: { key: plantilla } };
  },
  execute: async ({ key }) => fromFormState(await resetMailTemplate(key), "Texto por defecto restaurado."),
});

/* ============================ tienda: marca y políticas ============================ */

const editarMarca = defineWrite({
  name: "editar_marca_politicas",
  description: "PROPONE cambiar los datos de la tienda: marca (nombre, razón social, frase, logo, logo claro y favicon desde adjuntos del chat) y políticas (años de garantía, días para devolver, hora de corte de despacho, plazos Santiago/regiones, texto de medios de pago). Se publica al confirmar. El usuario debe confirmar.",
  schema: z.object({
    nombre: z.string().trim().min(1).max(60).optional(),
    razon_social: z.string().trim().max(120).optional(),
    frase: z.string().trim().max(160).optional(),
    logo: imageUrlSchema.optional(),
    logo_claro: imageUrlSchema.optional().describe("Versión clara para fondos oscuros."),
    favicon: imageUrlSchema.optional(),
    garantia_anos: z.number().int().min(0).max(10).optional(),
    dias_devolucion: z.number().int().min(0).max(120).optional(),
    hora_corte: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM").optional(),
    plazo_santiago: z.string().trim().min(1).max(20).optional().describe("P. ej. '1 a 2 días hábiles'."),
    plazo_regiones: z.string().trim().min(1).max(20).optional(),
    pagos_titulo: z.string().trim().max(60).optional(),
    pagos_texto: z.string().trim().max(160).optional(),
  }),
  payload: z.object({ brand: z.record(z.string(), z.unknown()).nullable(), policies: z.record(z.string(), z.unknown()).nullable() }),
  prepare: async (a) => {
    const { settings } = await adminLoadContent("home");
    const b = settings.brand;
    const p = settings.policies;
    const brand = { ...b, name: a.nombre ?? b.name, legal_name: a.razon_social ?? b.legal_name, claim: a.frase ?? b.claim, logo_url: a.logo ?? b.logo_url, logo_light_url: a.logo_claro ?? b.logo_light_url, favicon_url: a.favicon ?? b.favicon_url };
    const policies = { ...p, warranty_years: a.garantia_anos ?? p.warranty_years, return_days: a.dias_devolucion ?? p.return_days, cutoff_hour: a.hora_corte ?? p.cutoff_hour, rm_days: a.plazo_santiago ?? p.rm_days, regions_days: a.plazo_regiones ?? p.regions_days, payments_title: a.pagos_titulo ?? p.payments_title, payments_text: a.pagos_texto ?? p.payments_text };
    const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
    const rows = diffRows([
      ["Nombre", s(b.name), s(brand.name)],
      ["Razón social", s(b.legal_name), s(brand.legal_name)],
      ["Frase", s(b.claim), s(brand.claim)],
      ["Logo", s(b.logo_url), s(brand.logo_url)],
      ["Logo claro", s(b.logo_light_url), s(brand.logo_light_url)],
      ["Favicon", s(b.favicon_url), s(brand.favicon_url)],
      ["Años de garantía", s(p.warranty_years), s(policies.warranty_years)],
      ["Días para devolver", s(p.return_days), s(policies.return_days)],
      ["Hora de corte", s(p.cutoff_hour), s(policies.cutoff_hour)],
      ["Plazo Santiago", s(p.rm_days), s(policies.rm_days)],
      ["Plazo regiones", s(p.regions_days), s(policies.regions_days)],
      ["Medios de pago (título)", s(p.payments_title), s(policies.payments_title)],
      ["Medios de pago (texto)", s(p.payments_text), s(policies.payments_text)],
    ]);
    if (!rows.length) return { error: "No hay cambios." };
    const imgs = [a.logo, a.logo_claro, a.favicon].filter((u): u is string => Boolean(u));
    const preview: PreviewBlock[] = [{ kind: "fields", rows }];
    if (imgs.length) preview.push({ kind: "images", title: "Imágenes nuevas", urls: imgs });
    preview.push({ kind: "note", tone: "warn", text: "Se ve en todo el sitio y en los correos al confirmar." });
    const brandChanged = JSON.stringify(brand) !== JSON.stringify(b);
    const policiesChanged = JSON.stringify(policies) !== JSON.stringify(p);
    return { summary: "Cambiar datos de la tienda", preview, payload: { brand: brandChanged ? brand : null, policies: policiesChanged ? policies : null } };
  },
  execute: async ({ brand, policies }) => {
    if (brand) {
      const r = await saveSiteSettings("brand", brand);
      if (!r.ok || !policies) return toExec(r);
    }
    if (policies) return toExec(await saveSiteSettings("policies", policies));
    return { ok: true, message: "Sin cambios." };
  },
});

/* ============================ pixeles y verificaciones ============================ */

const editarSeguimiento = defineWrite({
  name: "editar_seguimiento",
  description: "PROPONE cambiar los pixeles y verificaciones del sitio (Canales y seguimiento): ID del pixel de Meta, GA4 (G-XXXX), pixel de TikTok, códigos de verificación de dominio (Meta, Google, TikTok; se puede pegar la etiqueta <meta> completa) y códigos de prueba. Texto vacío lo quita. El usuario debe confirmar.",
  schema: z.object({
    pixel_meta: z.string().trim().max(400).optional(),
    ga4: z.string().trim().max(400).optional(),
    pixel_tiktok: z.string().trim().max(400).optional(),
    verificacion_meta: z.string().trim().max(400).optional(),
    verificacion_google: z.string().trim().max(400).optional(),
    verificacion_tiktok: z.string().trim().max(400).optional(),
    codigo_prueba_meta: z.string().trim().max(400).optional(),
    codigo_prueba_tiktok: z.string().trim().max(400).optional(),
  }),
  payload: z.object({ tracking: z.record(z.string(), z.string()) }),
  prepare: async (a) => {
    const cur = await getTrackingSettings();
    const next = {
      ...cur,
      ...(a.pixel_meta !== undefined && { meta_pixel_id: a.pixel_meta }),
      ...(a.ga4 !== undefined && { ga4_id: a.ga4 }),
      ...(a.pixel_tiktok !== undefined && { tiktok_pixel_id: a.pixel_tiktok }),
      ...(a.verificacion_meta !== undefined && { meta_domain_verification: a.verificacion_meta }),
      ...(a.verificacion_google !== undefined && { google_site_verification: a.verificacion_google }),
      ...(a.verificacion_tiktok !== undefined && { tiktok_site_verification: a.verificacion_tiktok }),
      ...(a.codigo_prueba_meta !== undefined && { meta_test_event_code: a.codigo_prueba_meta }),
      ...(a.codigo_prueba_tiktok !== undefined && { tiktok_test_event_code: a.codigo_prueba_tiktok }),
    };
    const labels: Record<string, string> = { meta_pixel_id: "Pixel de Meta", ga4_id: "Google Analytics 4", tiktok_pixel_id: "Pixel de TikTok", meta_domain_verification: "Verificación Meta", google_site_verification: "Verificación Google", tiktok_site_verification: "Verificación TikTok", meta_test_event_code: "Código de prueba Meta", tiktok_test_event_code: "Código de prueba TikTok" };
    const rows = diffRows(Object.keys(labels).map((k) => [labels[k], String(cur[k as keyof typeof cur] ?? ""), String(next[k as keyof typeof next] ?? "")]));
    if (!rows.length) return { error: "No hay cambios." };
    return { summary: "Cambiar pixeles y verificaciones", preview: [{ kind: "fields", rows }, { kind: "note", tone: "info", text: "Se aplica en todo el sitio al confirmar. Si el formato no es válido, el panel lo rechaza." }], payload: { tracking: next } };
  },
  execute: async ({ tracking }) => toExec(await saveTrackingSettings(tracking)),
});

/* ================================ contenido (CMS) ================================ */

const ordenarFaqs = defineWrite({
  name: "ordenar_preguntas_frecuentes",
  description: "PROPONE un nuevo orden de las preguntas frecuentes (se publica al confirmar). `orden` = posiciones actuales según ver_contenido_sitio (1 = primera) en el orden nuevo; debe incluirlas todas.",
  schema: z.object({ orden: z.array(z.number().int().min(1).max(100)).min(1).max(100) }),
  payload: z.object({ ids: z.array(z.string().uuid()).min(1) }),
  prepare: async ({ orden }) => {
    const { faqs } = await adminLoadContent("home");
    if (orden.length !== faqs.length || new Set(orden).size !== orden.length || orden.some((n) => n > faqs.length)) return { error: `Indica las ${faqs.length} posiciones, sin repetir.` };
    const next = orden.map((n) => faqs[n - 1]);
    return {
      summary: "Reordenar las preguntas frecuentes",
      preview: [{ kind: "table", columns: ["#", "Antes", "Después"], rows: faqs.map((f, i) => [String(i + 1), clip(f.question, 70) ?? "", clip(next[i].question, 70) ?? ""]) }],
      payload: { ids: next.map((f) => f.id) },
    };
  },
  execute: async ({ ids }) => toExec(await reorderFaqs(ids)),
});

const programarSeccion = defineWrite({
  name: "programar_seccion",
  description: "PROPONE programar cuándo se muestra una sección de la portada (desde / hasta, hora Chile), p. ej. un banner de Black Friday. Vacío = sin límite; ambos vacíos = se muestra siempre. Se aplica al confirmar.",
  schema: z.object({
    seccion: z.string().trim().min(1).max(40).describe("id, prefijo de 8 caracteres o posición (1 = primera)"),
    desde: z.union([clDateArg, z.literal("")]).optional(),
    hasta: z.union([clDateArg, z.literal("")]).optional(),
  }),
  payload: z.object({ id: z.string().uuid(), starts_at: z.string(), ends_at: z.string() }),
  prepare: async (a) => {
    const { sections } = await adminLoadContent("home");
    const r = a.seccion.trim().toLowerCase();
    const s = /^\d{1,2}$/.test(r) ? sections[Number(r) - 1] : r.length >= 8 ? sections.find((x) => x.id.startsWith(r)) : undefined;
    if (!s) return { error: `No encontré la sección "${a.seccion}". Usa ver_contenido_sitio.` };
    const conv = (v: string | undefined, cur: string | null, end: boolean) => (v === undefined ? (cur ?? "") : v === "" ? "" : (clToIso(v, end) ?? "invalid"));
    const starts = conv(a.desde, s.starts_at, false);
    const ends = conv(a.hasta, s.ends_at, true);
    if (starts === "invalid" || ends === "invalid") return { error: "Fecha inválida." };
    if (starts && ends && Date.parse(ends) <= Date.parse(starts)) return { error: "El fin debe ser posterior al inicio." };
    const label = (SECTION_LABEL as Record<string, string>)[s.type] ?? s.type;
    const rows = diffRows([["Desde", s.starts_at ? fmtCl(s.starts_at) : "Siempre", starts ? fmtCl(starts) : "Siempre"], ["Hasta", s.ends_at ? fmtCl(s.ends_at) : "Sin término", ends ? fmtCl(ends) : "Sin término"]]);
    if (!rows.length) return { error: "No hay cambios." };
    return { summary: `Programar "${label}"`, preview: [{ kind: "fields", title: label, rows }, { kind: "note", tone: "info", text: "Se aplica al confirmar. Fuera de esas fechas la sección no se ve." }], payload: { id: s.id, starts_at: starts, ends_at: ends } };
  },
  execute: async ({ id, starts_at, ends_at }) => toExec(await setSectionWindow(id, { starts_at, ends_at })),
});

const restaurarVersion = defineWrite({
  name: "restaurar_version",
  description: "PROPONE restaurar una versión anterior del contenido (id de ver_historial_contenido). Preguntas y ajustes se aplican al tiro; secciones y menús vuelven como borrador (luego publicar_o_descartar_borrador o editar_menu). El usuario debe confirmar.",
  schema: z.object({ version: z.number().int().positive() }),
  payload: z.object({ id: z.number().int().positive() }),
  prepare: async ({ version }) => {
    const { revisions } = await adminLoadContent("home");
    const r = revisions.find((x) => x.id === version);
    if (!r) return { error: "No encontré esa versión. Usa ver_historial_contenido." };
    const draft = r.entity === "section" || r.entity === "menu";
    return {
      summary: `Restaurar versión del ${fmtCl(r.created_at)} (${r.entity})`,
      preview: [{ kind: "fields", rows: [{ label: "Elemento", after: `${r.entity} · ${r.entity_id}` }, { label: "Nota", after: r.note ?? "—" }] }, { kind: "note", tone: draft ? "info" : "warn", text: draft ? "Vuelve como borrador: aún no se ve en la tienda." : "Se aplica en la tienda al confirmar (lo actual queda guardado en el historial)." }],
      payload: { id: r.id },
    };
  },
  execute: async ({ id }) => toExec(await restoreRevision(id)),
});

/* ============================ Instagram y calendario ============================ */

const publicarInstagram = defineWrite({
  name: "publicar_producto_instagram",
  description: `PROPONE publicar AHORA un producto en el Instagram conectado (como Canales → Meta → Publicar): fotos de la galería del producto (posiciones de ver_producto, máx. ${IG_CAROUSEL_MAX}) y texto. Es público e inmediato. El usuario debe confirmar.`,
  schema: z.object({
    producto: z.string().trim().min(1).max(100).describe("id, SKU o slug"),
    fotos: z.array(z.number().int().min(1).max(41)).min(1).max(IG_CAROUSEL_MAX).optional().describe("Posiciones de las fotos. Por defecto la principal."),
    texto: z.string().trim().min(1).max(IG_CAPTION_MAX),
  }),
  payload: z.object({ productId: z.string().uuid(), images: z.array(z.string()).min(1).max(IG_CAROUSEL_MAX), caption: z.string() }),
  prepare: async (a) => {
    const { conn } = await getMetaConnection();
    if (!conn?.hasToken || !conn.ig_user_id) return { error: "Instagram no está conectado. Se conecta con un clic en /admin/canales/meta." };
    if (conn.needs_reconnect) return { error: "La conexión con Meta expiró. Hay que reconectar en /admin/canales/meta." };
    const p = await resolveProduct(a.producto);
    if (!p) return { error: `No encontré el producto "${a.producto}".` };
    const photos = [p.image_url, ...p.gallery_images].filter((u): u is string => Boolean(u));
    if (!photos.length) return { error: "El producto no tiene fotos." };
    const picks = [...new Set(a.fotos ?? [1])];
    if (picks.some((n) => n > photos.length)) return { error: `El producto tiene ${photos.length} foto(s).` };
    const images = picks.map((n) => photos[n - 1]);
    return {
      summary: `Publicar "${p.name}" en Instagram (@${conn.ig_username ?? "cuenta conectada"})`,
      preview: [
        { kind: "images", title: images.length > 1 ? `Carrusel de ${images.length} fotos` : "Foto", urls: images },
        { kind: "fields", rows: [{ label: "Texto", after: clip(a.texto, 600) ?? "" }] },
        { kind: "note", tone: "warn", text: "Se publica al instante y es público. Para programarlo, usa el calendario." },
      ],
      payload: { productId: p.id, images, caption: a.texto },
    };
  },
  execute: async (p) => {
    const r = await publishProductToInstagram(p);
    return { ok: r.ok, message: r.ok && r.permalink ? `${r.message} ${r.permalink}` : r.message };
  },
});

const CAL_ACTIONS = ["cancelar", "eliminar", "duplicar", "reintentar"] as const;

const gestionarPostCalendario = defineWrite({
  name: "gestionar_post_calendario",
  description: "PROPONE cancelar (no se publica), eliminar, duplicar (como borrador un día después) o reintentar (si falló o se canceló) un post del calendario de Instagram. id de ver_calendario. Para mover la fecha usa programar_post. El usuario debe confirmar.",
  schema: z.object({ id: z.uuid().describe("id del post (de ver_calendario)."), accion: z.enum(CAL_ACTIONS) }),
  payload: z.object({ id: z.string().uuid(), accion: z.enum(CAL_ACTIONS) }),
  prepare: async ({ id, accion }) => {
    const post = await getCalendarPost(id);
    if (!post) return { error: "No encontré ese post. Usa ver_calendario." };
    const when = utcToLocal(post.scheduled_at);
    const desc = `${CAL_KIND_LABEL[post.kind]} · ${CAL_STATUS_LABEL[post.status]}${when ? ` · ${when.date} ${when.time}` : ""}`;
    if (accion === "cancelar" && !["draft", "scheduled", "failed"].includes(post.status)) return { error: "Solo se cancelan borradores, programados o fallidos." };
    if (accion === "reintentar" && !["failed", "canceled"].includes(post.status)) return { error: "Solo se reintentan posts fallidos o cancelados." };
    if (accion === "eliminar" && post.status === "publishing") return { error: "Se está publicando: espera a que termine." };
    const verb = { cancelar: "Cancelar", eliminar: "Eliminar", duplicar: "Duplicar", reintentar: "Reintentar" }[accion];
    const note: PreviewBlock =
      accion === "eliminar" ? { kind: "note", tone: "warn", text: post.status === "published" ? "Se borra del calendario (no de Instagram) junto con sus archivos." : "Se borra del calendario junto con sus archivos. No se puede deshacer." }
      : accion === "cancelar" ? { kind: "note", tone: "info", text: "Queda cancelado y no se publicará (se puede reintentar)." }
      : accion === "reintentar" ? { kind: "note", tone: "warn", text: "Se vuelve a programar y se publicará en Instagram." }
      : { kind: "note", tone: "info", text: "La copia queda como borrador un día después." };
    return { summary: `${verb} post del calendario`, preview: [{ kind: "fields", rows: [{ label: "Post", after: desc }, { label: "Texto", after: clip(post.caption, 200) ?? "—" }] }, note], payload: { id, accion } };
  },
  execute: async ({ id, accion }) => {
    const r = accion === "cancelar" ? await cancelCalendarPost(id) : accion === "eliminar" ? await deleteCalendarPost(id) : accion === "duplicar" ? await duplicateCalendarPost(id) : await retryCalendarPost(id);
    return okMsg(r);
  },
});

const editarPostSocial = defineWrite({
  name: "editar_post_social",
  description: "PROPONE editar una publicación de Contenido social (reels/posts que se muestran en la tienda): mostrar u ocultar, destacar, texto, etiqueta, productos vinculados (SKU; el primero es el principal, máx. 8) o eliminarla. id de ver_contenido_social. El usuario debe confirmar.",
  schema: z.object({
    id: z.uuid().describe("id de ver_contenido_social"),
    visible: z.boolean().optional(),
    destacado: z.boolean().optional(),
    texto: z.string().trim().max(2200).optional(),
    etiqueta: z.string().trim().max(80).optional(),
    productos: z.array(z.string().trim().min(1).max(100)).max(8).optional().describe("SKU/slug; reemplaza los actuales."),
    eliminar: z.boolean().optional(),
  }),
  payload: z.object({
    id: z.string().uuid(),
    eliminar: z.boolean(),
    update: z.object({ visible: z.boolean().optional(), featured: z.boolean().optional(), caption: z.string().optional(), badge_text: z.string().optional() }),
    links: z.array(z.object({ productId: z.string().uuid(), primary: z.boolean() })).nullable(),
  }),
  prepare: async (a) => {
    const post = (await adminSocialPosts()).find((p) => p.id === a.id);
    if (!post) return { error: "No encontré esa publicación. Usa ver_contenido_social." };
    const thumb = post.posterUrl ?? post.imageUrls[0] ?? null;
    const thumbBlock: PreviewBlock[] = thumb ? [{ kind: "images", urls: [thumb] }] : [];
    if (a.eliminar) {
      return { summary: "Eliminar publicación de Contenido social", preview: [...thumbBlock, { kind: "note", tone: "warn", text: "Se borra de la tienda junto con sus archivos (no de Instagram). No se puede deshacer." }], payload: { id: post.id, eliminar: true, update: {}, links: null } };
    }
    let links: Array<{ productId: string; primary: boolean }> | null = null;
    let names: string[] = [];
    if (a.productos) {
      const found: Array<{ id: string; name: string }> = [];
      for (const ref of a.productos) {
        const p = await resolveProduct(ref);
        if (!p) return { error: `No encontré el producto "${ref}".` };
        found.push({ id: p.id, name: p.name });
      }
      links = found.map((p, i) => ({ productId: p.id, primary: i === 0 }));
      names = found.map((p) => p.name);
    }
    const update = { visible: a.visible, featured: a.destacado, caption: a.texto, badge_text: a.etiqueta };
    const rows = diffRows([
      ["Visible en la tienda", yesNo(post.visible), a.visible === undefined ? yesNo(post.visible) : yesNo(a.visible)],
      ["Destacado", yesNo(post.featured), a.destacado === undefined ? yesNo(post.featured) : yesNo(a.destacado)],
      ["Texto", clip(post.caption, 160) ?? "", a.texto === undefined ? (clip(post.caption, 160) ?? "") : (clip(a.texto, 160) ?? "")],
      ["Etiqueta", post.badge_text ?? "", a.etiqueta ?? post.badge_text ?? ""],
      ["Productos", post.products.map((p) => p.name).join(", "), links ? names.join(", ") : post.products.map((p) => p.name).join(", ")],
    ]);
    if (!rows.length) return { error: "No hay cambios." };
    if (a.visible && !(links ? links.length : post.products.length)) return { error: "Vincula al menos un producto antes de mostrarla en la tienda." };
    return { summary: "Editar publicación de Contenido social", preview: [...thumbBlock, { kind: "fields", rows }], payload: { id: post.id, eliminar: false, update, links } };
  },
  execute: async ({ id, eliminar, update, links }) => {
    if (eliminar) return okMsg(await deleteSocialPost(id));
    if (links) {
      const r = await setSocialPostProducts(id, links);
      if (!r.ok) return okMsg(r);
    }
    const patch = Object.fromEntries(Object.entries(update).filter(([, v]) => v !== undefined));
    if (!Object.keys(patch).length) return { ok: true, message: "Productos actualizados." };
    return okMsg(await updateSocialPost(id, patch));
  },
});

export const extraWriteTools = [
  crearPromocion,
  alcancePromocion,
  eliminarDescuento,
  editarColeccionPagina,
  ordenarFotos,
  duplicarProducto,
  reembolsarPedido,
  sincronizarPagoFlow,
  notaPedido,
  estadoPedidos,
  configurarCorreo,
  restaurarPlantilla,
  editarMarca,
  editarSeguimiento,
  ordenarFaqs,
  programarSeccion,
  restaurarVersion,
  publicarInstagram,
  gestionarPostCalendario,
  editarPostSocial,
];
