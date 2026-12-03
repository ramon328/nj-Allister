import "server-only";
import { z } from "zod";
import { initialFormState } from "@/lib/form-state";
import type { Json } from "@/lib/supabase/database.types";
import { bulkProducts, deleteProduct, saveCollection } from "@/features/catalog/actions";
import { adminListCollections } from "@/features/catalog/queries";
import { saveCustomerNote } from "@/features/customers/actions";
import { filterCustomers, getCustomer, listCustomers, type CustomerFilter, type CustomerSummary } from "@/features/customers/queries";
import { addSection, duplicateSection, publishSection, saveSiteSettings, setSectionDeleted } from "@/features/cms/actions";
import { adminLoadContent } from "@/features/cms/queries";
import { CMS_PAGES, CMS_PAGE_KEYS, SECTION_LABEL, SECTION_TYPES, type CmsResult, type SectionType } from "@/features/cms/schemas";
import { ORDER_STATUS_LABEL } from "@/features/orders/schemas";
import { defineRead, defineWrite, type ExecResult } from "./define";
import { slugify } from "@/lib/format";
import { clp, findProducts, imageUrlSchema, maskEmail, productFilterSchema, resolveProduct, revalidateCatalog, toFormData } from "./helpers";

/* Lo que el panel hace y al asistente le faltaba: clientes, colecciones (crear y asignar productos),
   borrar productos, agregar/duplicar/eliminar secciones de la tienda, SEO y notas de clientes.
   Cada escritura es una PROPUESTA que el admin confirma, y al confirmar corre la MISMA acción del panel. */

const MAX_BULK = 200;
const toExec = (r: CmsResult<unknown>): ExecResult => ({ ok: r.ok, message: r.message, details: !r.ok && r.fieldErrors ? (r.fieldErrors as Json) : undefined });
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-CL", { timeZone: "America/Santiago" }) : "—");
const SEGMENTS = ["todos", "compradores", "recurrentes", "cuentas", "sin-compra"] as const;

/** Cliente por correo exacto o por nombre/correo parcial (único). El modelo solo ve correos enmascarados. */
async function findCustomer(ref: string): Promise<CustomerSummary | { error: string }> {
  const all = await listCustomers();
  const r = ref.trim().toLowerCase();
  const exact = all.find((c) => c.email.toLowerCase() === r);
  if (exact) return exact;
  const hits = all.filter((c) => c.name.toLowerCase().includes(r) || c.email.toLowerCase().includes(r));
  if (hits.length === 1) return hits[0];
  if (!hits.length) return { error: `No encontré un cliente "${ref}".` };
  return { error: `Hay ${hits.length} clientes que coinciden con "${ref}": ${hits.slice(0, 5).map((c) => `${c.name} (${maskEmail(c.email)})`).join(", ")}. Pide el nombre completo.` };
}

const customerRow = (c: CustomerSummary) => ({
  nombre: c.name,
  correo: maskEmail(c.email),
  pedidos: c.orders,
  pedidos_pagados: c.paidOrders,
  total_gastado: clp(c.spent),
  ultimo_pedido: fmtDate(c.lastOrderAt),
  tiene_cuenta: c.hasAccount,
});

export const moreReadTools = [
  defineRead({
    name: "ver_clientes",
    description: "Clientes de la tienda (como /admin/clientes): nombre, correo enmascarado, pedidos, total gastado y último pedido. Filtra por segmento o búsqueda.",
    schema: z.object({
      buscar: z.string().trim().max(80).optional().describe("Nombre, correo o teléfono."),
      segmento: z.enum(SEGMENTS).optional(),
      limite: z.number().int().min(1).max(50).optional(),
    }),
    run: async ({ buscar, segmento, limite }) => {
      const all = await listCustomers();
      const list = filterCustomers(all, { q: buscar, segment: segmento as CustomerFilter["segment"] });
      return { total: list.length, clientes: list.slice(0, limite ?? 20).map(customerRow) };
    },
  }),
  defineRead({
    name: "ver_cliente",
    description: "Ficha de un cliente: datos, pedidos (número, fecha, total, estado), direcciones usadas y nota interna.",
    schema: z.object({ cliente: z.string().trim().min(2).max(120).describe("Nombre o correo.") }),
    run: async ({ cliente }) => {
      const c = await findCustomer(cliente);
      if ("error" in c) return c;
      const d = await getCustomer(c.email);
      if (!d) return { error: "No encontré la ficha del cliente." };
      return {
        ...customerRow(d.summary),
        pedidos: d.orders.slice(0, 20).map((o) => ({ numero: o.number, fecha: fmtDate(o.created_at), total: clp(o.total_clp), estado: ORDER_STATUS_LABEL[o.status] })),
        comunas: d.addresses.map((a) => a.comuna).filter(Boolean),
        nota_interna: d.note.text || null,
      };
    },
  }),
];

/* --------------------------------- colecciones --------------------------------- */

async function resolveCollection(ref: string) {
  const cols = await adminListCollections();
  const r = ref.trim().toLowerCase();
  return cols.find((c) => c.id === ref || c.slug.toLowerCase() === r || c.name.toLowerCase() === r) ?? null;
}

const coleccionProductos = defineWrite({
  name: "coleccion_productos",
  description: "PROPONE agregar o quitar productos de una colección (lista de SKU/nombres o filtro, máx. 200). Igual que las acciones masivas de /admin/productos. El usuario debe confirmar.",
  schema: z
    .object({
      coleccion: z.string().trim().min(1).max(80).describe("Nombre o slug de la colección."),
      accion: z.enum(["agregar", "quitar"]),
      productos: z.array(z.string().trim().min(1).max(100)).max(MAX_BULK).optional(),
      filtro: productFilterSchema.optional(),
    })
    .refine((d) => d.productos?.length || d.filtro, { message: "Indica productos o un filtro." }),
  payload: z.object({ ids: z.array(z.string().uuid()).min(1).max(MAX_BULK), collectionId: z.string().uuid(), accion: z.enum(["agregar", "quitar"]) }),
  prepare: async (a) => {
    const col = await resolveCollection(a.coleccion);
    if (!col) return { error: `No encontré la colección "${a.coleccion}". Usa listar_colecciones.` };
    const { items, total, missing } = await findProducts({ refs: a.productos, filter: a.filtro, limit: MAX_BULK + 1 });
    if (missing.length) return { error: `No encontré: ${missing.slice(0, 10).join(", ")}.` };
    if (total > MAX_BULK) return { error: `Son ${total} productos; el máximo por acción es ${MAX_BULK}.` };
    if (!items.length) return { error: "No hay productos para cambiar." };
    return {
      summary: `${a.accion === "agregar" ? "Agregar" : "Quitar"} ${items.length} producto(s) ${a.accion === "agregar" ? "a" : "de"} "${col.name}"`,
      preview: [{ kind: "table", columns: ["SKU", "Producto"], rows: items.slice(0, 25).map((p) => [p.sku, p.name]), total: items.length }],
      payload: { ids: items.map((p) => p.id), collectionId: col.id, accion: a.accion },
    };
  },
  execute: async (p) => {
    const r = await bulkProducts(p.ids, { op: p.accion === "agregar" ? "coleccion-agregar" : "coleccion-quitar", collectionId: p.collectionId });
    revalidateCatalog();
    return { ok: r.status === "success", message: r.message ?? (r.status === "success" ? "Listo." : "No se pudo.") };
  },
});

const crearColeccion = defineWrite({
  name: "crear_coleccion",
  description: "PROPONE crear una colección nueva (nombre, subtítulo, descripción, etiqueta, foto de adjunto del chat, visible). Después se le asignan productos con coleccion_productos. El usuario debe confirmar.",
  schema: z.object({
    nombre: z.string().trim().min(2).max(60),
    subtitulo: z.string().trim().max(120).optional(),
    descripcion: z.string().trim().max(600).optional(),
    etiqueta: z.string().trim().max(30).optional().describe("P. ej. 'NUEVO' o '40% OFF'."),
    imagen: imageUrlSchema.optional(),
    visible: z.boolean().optional().describe("Por defecto false (oculta hasta que tenga productos)."),
  }),
  payload: z.object({ slug: z.string(), name: z.string(), tagline: z.string(), description: z.string(), image_url: z.string(), badge: z.string(), sort: z.number().int(), active: z.boolean() }),
  prepare: async (a) => {
    const cols = await adminListCollections();
    const slug = slugify(a.nombre);
    if (cols.some((c) => c.slug === slug || c.name.toLowerCase() === a.nombre.toLowerCase())) return { error: `Ya existe una colección "${a.nombre}". Edítala con cambiar_banner.` };
    const next = { slug, name: a.nombre, tagline: a.subtitulo ?? "", description: a.descripcion ?? "", image_url: a.imagen ?? "", badge: a.etiqueta ?? "", sort: Math.max(0, ...cols.map((c) => c.sort)) + 1, active: a.visible ?? false };
    return {
      summary: `Crear la colección "${a.nombre}"`,
      preview: [
        { kind: "fields", rows: [{ label: "Nombre", after: next.name }, { label: "Dirección", after: `/coleccion/${slug}` }, { label: "Subtítulo", after: next.tagline || "—" }, { label: "Etiqueta", after: next.badge || "—" }, { label: "Visible", after: next.active ? "Sí" : "No" }] },
        ...(a.imagen ? [{ kind: "images" as const, title: "Foto", urls: [a.imagen] }] : []),
      ],
      payload: next,
    };
  },
  execute: async (p) => {
    const r = await saveCollection(initialFormState, toFormData({ ...p }));
    return { ok: r.status === "success", message: r.status === "success" ? `Colección "${p.name}" creada.` : (r.message ?? "No se pudo crear.") };
  },
});

/* --------------------------------- productos --------------------------------- */

const eliminarProducto = defineWrite({
  name: "eliminar_producto",
  description: "PROPONE borrar un producto. Si tiene pedidos no se puede (en ese caso sugiere ocultarlo con cambiar_visibilidad). El usuario debe confirmar.",
  schema: z.object({ producto: z.string().trim().min(1).max(100).describe("SKU, nombre o slug.") }),
  payload: z.object({ id: z.string().uuid(), name: z.string(), slug: z.string() }),
  prepare: async (a) => {
    const p = await resolveProduct(a.producto);
    if (!p) return { error: `No encontré el producto "${a.producto}".` };
    return {
      summary: `Borrar el producto "${p.name}" (${p.sku})`,
      preview: [{ kind: "note", tone: "warn", text: "Se borra para siempre. Si solo quieres que no se vea, es mejor ocultarlo." }, ...(p.image_url ? [{ kind: "images" as const, urls: [p.image_url] }] : [])],
      payload: { id: p.id, name: p.name, slug: p.slug },
    };
  },
  execute: async (p) => {
    const r = await deleteProduct(p.id);
    revalidateCatalog([p.slug]);
    return { ok: r.status === "success", message: r.status === "success" ? `"${p.name}" borrado.` : (r.message ?? "No se pudo borrar.") };
  },
});

/* --------------------------------- clientes --------------------------------- */

const notaCliente = defineWrite({
  name: "nota_cliente",
  description: "PROPONE guardar (o borrar, con texto vacío) la nota interna de un cliente. Solo la ve el equipo. El usuario debe confirmar.",
  schema: z.object({ cliente: z.string().trim().min(2).max(120), nota: z.string().trim().max(1000) }),
  payload: z.object({ email: z.string().email(), note: z.string() }),
  prepare: async (a) => {
    const c = await findCustomer(a.cliente);
    if ("error" in c) return c;
    const d = await getCustomer(c.email);
    return {
      summary: a.nota ? `Guardar nota de ${c.name}` : `Borrar la nota de ${c.name}`,
      preview: [{ kind: "fields", rows: [{ label: "Nota interna", before: d?.note.text || "—", after: a.nota || "—" }] }],
      payload: { email: c.email, note: a.nota },
    };
  },
  execute: async (p) => {
    const r = await saveCustomerNote(initialFormState, toFormData({ email: p.email, note: p.note }));
    return { ok: r.status === "success", message: r.message ?? "Listo." };
  },
});

/* --------------------------------- tienda (CMS) --------------------------------- */

const pageKey = z.enum(CMS_PAGE_KEYS);
const sectionType = z.enum(SECTION_TYPES as unknown as [SectionType, ...SectionType[]]);
const pageLabel = (k: string) => CMS_PAGES.find((p) => p.key === k)?.label ?? k;

const agregarSeccion = defineWrite({
  name: "agregar_seccion",
  description: `PROPONE agregar una sección nueva (con texto de ejemplo) al final de una página de la tienda, como "Agregar sección" de Personalizar tienda. Al confirmar se ve en la tienda; luego se edita con editar_seccion. Tipos: ${SECTION_TYPES.map((t) => `${t} (${SECTION_LABEL[t]})`).join(", ")}.`,
  schema: z.object({ tipo: sectionType, pagina: pageKey.optional().describe("Por defecto la portada (home).") }),
  payload: z.object({ tipo: sectionType, pagina: pageKey }),
  prepare: async (a) => {
    const pagina = a.pagina ?? "home";
    return {
      summary: `Agregar "${SECTION_LABEL[a.tipo]}" en ${pageLabel(pagina)}`,
      preview: [{ kind: "note", tone: "info", text: "Se agrega al final con textos de ejemplo y se ve en la tienda al confirmar. Pide cambiar los textos o fotos después." }],
      payload: { tipo: a.tipo, pagina },
    };
  },
  execute: async (p) => {
    const r = await addSection(p.tipo, p.pagina);
    if (!r.ok || !r.data) return toExec(r);
    const pub = await publishSection(r.data.id);
    return pub.ok ? { ok: true, message: `Sección agregada y visible en la tienda (id ${r.data.id.slice(0, 8)}). Edítala con editar_seccion.` } : toExec(pub);
  },
});

const duplicarEliminarSeccion = defineWrite({
  name: "duplicar_o_eliminar_seccion",
  description: "PROPONE duplicar o eliminar una sección de la portada (id de 8+ caracteres o posición, según ver_contenido_sitio). Al confirmar se ve en la tienda. El usuario debe confirmar.",
  schema: z.object({ seccion: z.string().trim().min(1).max(40), accion: z.enum(["duplicar", "eliminar"]) }),
  payload: z.object({ id: z.string().uuid(), accion: z.enum(["duplicar", "eliminar"]), label: z.string() }),
  prepare: async (a) => {
    const { sections } = await adminLoadContent("home");
    const r = a.seccion.trim().toLowerCase();
    const s = /^\d{1,2}$/.test(r) ? sections[Number(r) - 1] : r.length >= 8 ? sections.find((x) => x.id.startsWith(r)) : undefined;
    if (!s) return { error: `No encontré la sección "${a.seccion}". Usa ver_contenido_sitio.` };
    const label = (SECTION_LABEL as Record<string, string>)[s.type] ?? s.type;
    return {
      summary: `${a.accion === "duplicar" ? "Duplicar" : "Eliminar"} la sección "${label}"`,
      preview: [{ kind: "note", tone: a.accion === "eliminar" ? "warn" : "info", text: a.accion === "eliminar" ? "Deja de verse en la tienda al confirmar. Se puede recuperar desde el Historial de versiones." : "La copia queda al final de la página y se ve en la tienda; muévela con ordenar_secciones." }],
      payload: { id: s.id, accion: a.accion, label },
    };
  },
  execute: async (p) => {
    if (p.accion === "eliminar") {
      const r = await setSectionDeleted(p.id, true);
      return toExec(r.ok ? await publishSection(p.id) : r);
    }
    const r = await duplicateSection(p.id);
    return toExec(r.ok && r.data ? await publishSection(r.data.id) : r);
  },
});

const editarSeo = defineWrite({
  name: "editar_seo",
  description: "PROPONE cambiar el SEO general de la tienda (título por defecto, plantilla de título con %s, descripción para Google y foto para compartir en redes desde un adjunto). Se publica al confirmar.",
  schema: z.object({
    titulo: z.string().trim().min(5).max(90).optional(),
    plantilla_titulo: z.string().trim().max(60).optional().describe("Debe incluir %s, p. ej. '%s · Allister Eyewear'."),
    descripcion: z.string().trim().min(20).max(300).optional(),
    foto_compartir: imageUrlSchema.optional(),
  }),
  payload: z.object({ seo: z.record(z.string(), z.unknown()) }),
  prepare: async (a) => {
    const { settings } = await adminLoadContent("home");
    const cur = settings.seo;
    const next = {
      ...cur,
      ...(a.titulo !== undefined && { title_default: a.titulo }),
      ...(a.plantilla_titulo !== undefined && { title_template: a.plantilla_titulo }),
      ...(a.descripcion !== undefined && { description: a.descripcion }),
      ...(a.foto_compartir !== undefined && { og_image: a.foto_compartir }),
    };
    const rows = [
      ["Título", cur.title_default, next.title_default],
      ["Plantilla de título", cur.title_template, next.title_template],
      ["Descripción", cur.description, next.description],
      ["Foto para compartir", cur.og_image, next.og_image],
    ].filter(([, b, n]) => b !== n).map(([label, before, after]) => ({ label: String(label), before: String(before || "—"), after: String(after || "—") }));
    if (!rows.length) return { error: "No hay cambios." };
    if (!next.title_template.includes("%s")) return { error: "La plantilla de título debe incluir %s." };
    return { summary: "Cambiar el SEO de la tienda", preview: [{ kind: "fields", rows }], payload: { seo: next } };
  },
  execute: async (p) => toExec(await saveSiteSettings("seo", p.seo)),
});

export const moreWriteTools = [coleccionProductos, crearColeccion, eliminarProducto, notaCliente, agregarSeccion, duplicarEliminarSeccion, editarSeo];
