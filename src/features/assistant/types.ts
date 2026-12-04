import { z } from "zod";

/* Contrato entre la burbuja del panel (cliente) y /api/admin/asistente (servidor). Sin dependencias de servidor. */

/** Bloques de vista previa de una propuesta (lo que el admin revisa antes de confirmar). */
export type PreviewBlock =
  | { kind: "table"; title?: string; columns: string[]; rows: string[][]; total?: number }
  | { kind: "fields"; title?: string; rows: Array<{ label: string; before?: string | null; after: string }> }
  | { kind: "images"; title?: string; urls: string[] }
  | { kind: "note"; tone: "info" | "warn"; text: string };

export type Proposal = {
  id: string;
  tool: string;
  title: string;
  summary: string;
  preview: PreviewBlock[];
  expiresAt: string;
};

export type ToolStatus = "running" | "ok" | "error";

/** Eventos SSE que emite POST /api/admin/asistente. */
export type AssistantEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; callId: string; name: string; label: string; status: ToolStatus; detail?: string }
  | { type: "proposal"; proposal: Proposal }
  | { type: "error"; message: string }
  | { type: "done" };

export type ProposalDecision = "confirmar" | "cancelar";
export type ConfirmResponse = { ok: boolean; status: "confirmed" | "cancelled" | "failed" | "unavailable"; message: string };

export type HistoryItem = {
  id: number;
  createdAt: string;
  userEmail: string;
  tool: string;
  label: string;
  summary: string;
  ok: boolean;
  message: string;
};

/* ---------- validación de entrada (compartida para poder probarla) ---------- */

export const MAX_MESSAGES = 40;
export const MAX_MESSAGE_CHARS = 6000;
export const MAX_ATTACHMENTS = 6;

export const chatRequestSchema = z
  .object({
    messages: z
      .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(MAX_MESSAGE_CHARS) }))
      .min(1)
      .max(MAX_MESSAGES),
    attachments: z
      .array(z.object({ url: z.string().url().max(600), name: z.string().trim().max(120) }))
      .max(MAX_ATTACHMENTS)
      .optional()
      .default([]),
  })
  .refine((d) => d.messages[d.messages.length - 1]?.role === "user", { message: "El último mensaje debe ser del usuario." })
  .refine((d) => (d.messages[d.messages.length - 1]?.content.trim().length ?? 0) > 0 || d.attachments.length > 0, { message: "Mensaje vacío." });

export type ChatRequest = z.input<typeof chatRequestSchema>;

export const confirmRequestSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(["confirmar", "cancelar"]),
});

/** Nombres legibles de las herramientas (tarjetas del chat e historial). */
export const TOOL_LABELS: Record<string, string> = {
  buscar_productos: "Buscar productos",
  ver_producto: "Ver producto",
  listar_colecciones: "Ver colecciones",
  listar_descuentos: "Ver descuentos",
  ver_promociones: "Ver promociones automáticas",
  ver_configuracion: "Ver configuración",
  listar_pedidos: "Ver pedidos",
  ver_pedido: "Ver pedido",
  resumen_ventas: "Resumen de ventas",
  ver_pagos_flow: "Pagos con Flow",
  reembolso_flow: "Reembolso Flow (panel)",
  ver_estado_correo: "Estado del correo",
  listar_log_correos: "Registro de correos",
  actualizar_precio: "Cambiar precios",
  actualizar_stock: "Cambiar stock",
  cambiar_visibilidad: "Mostrar u ocultar productos",
  aplicar_opciones: "Aplicar opciones (aumento) a productos",
  crear_producto: "Crear producto",
  editar_producto: "Editar producto",
  crear_descuento: "Crear descuento",
  editar_descuento: "Editar descuento",
  desactivar_descuento: "Desactivar descuento",
  editar_promocion: "Editar promoción automática",
  cambiar_anuncios: "Barra de anuncios",
  cambiar_envio: "Costos de envío",
  cambiar_banner: "Banner de colección",
  cambiar_estado_pedido: "Estado de pedido",
  enviar_correo_pedido: "Reenviar correo de pedido",
  enviar_correo_prueba: "Correo de prueba",
  editar_plantilla_correo: "Editar plantilla de correo",
  activar_plantilla_correo: "Activar/desactivar plantilla",
  ver_contenido_sitio: "Ver contenido del sitio",
  editar_seccion: "Editar sección de la portada",
  publicar_o_descartar_borrador: "Publicar o descartar borrador",
  mostrar_ocultar_seccion: "Mostrar u ocultar sección",
  ordenar_secciones: "Ordenar portada",
  editar_menu: "Editar menú",
  editar_pregunta_frecuente: "Pregunta frecuente",
  editar_contacto: "Contacto y redes",
  ver_meta: "Ver Meta (anuncios e Instagram)",
  ver_calendario: "Ver calendario de Instagram",
  programar_post: "Programar post de Instagram",
  ver_clientes: "Ver clientes",
  ver_cliente: "Ver cliente",
  nota_cliente: "Nota de cliente",
  coleccion_productos: "Productos de una colección",
  crear_coleccion: "Crear colección",
  eliminar_producto: "Borrar producto",
  agregar_seccion: "Agregar sección",
  duplicar_o_eliminar_seccion: "Duplicar o eliminar sección",
  editar_seo: "SEO de la tienda",
  ver_avisos: "Ver avisos",
  ver_pagos_mercadopago: "Pagos con Mercado Pago",
  ver_inventario: "Ver inventario",
  ver_seguimiento: "Ver pixeles y verificaciones",
  ver_historial_contenido: "Historial del contenido",
  crear_promocion: "Crear promoción automática",
  cambiar_alcance_promocion: "Alcance de promoción",
  eliminar_descuento: "Borrar código de descuento",
  editar_pagina_coleccion: "Página de colección",
  ordenar_fotos_producto: "Fotos de producto",
  duplicar_producto: "Duplicar producto",
  reembolsar_pedido: "Reembolso de pedido",
  sincronizar_pago_flow: "Sincronizar pago con Flow",
  nota_pedido: "Nota y seguimiento de pedido",
  cambiar_estado_pedidos: "Estado de varios pedidos",
  configurar_correo: "Configuración del correo",
  restaurar_plantilla_correo: "Restaurar plantilla de correo",
  editar_marca_politicas: "Marca y políticas",
  editar_seguimiento: "Pixeles y verificaciones",
  ordenar_preguntas_frecuentes: "Ordenar preguntas frecuentes",
  programar_seccion: "Programar sección",
  restaurar_version: "Restaurar versión",
  publicar_producto_instagram: "Publicar en Instagram",
  gestionar_post_calendario: "Post del calendario",
  editar_post_social: "Contenido social",
};

export const toolLabel = (name: string) => TOOL_LABELS[name] ?? name;
