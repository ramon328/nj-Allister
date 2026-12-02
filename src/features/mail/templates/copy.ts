import type { MailTemplateKey } from "../types";

/**
 * Textos por defecto de cada plantilla. Admiten {numero} (N.º de pedido) y {nombre} (primer nombre del cliente).
 * El panel /admin/correo puede sobrescribir asunto, título e introducción.
 */
export const defaultTemplateCopy: Record<MailTemplateKey, { subject: string; heading: string; intro: string }> = {
  received: {
    subject: "Recibimos tu pedido N.º {numero} · falta un paso",
    heading: "Tu pedido está reservado",
    intro:
      "Hola {nombre}, gracias por elegir Allister. Guardamos tus lentes mientras completas el pago; apenas se confirme, empezamos a preparar tu pedido.",
  },
  paid: {
    subject: "Pago confirmado · pedido N.º {numero}",
    heading: "Pago confirmado. Ya son tuyos.",
    intro:
      "Gracias, {nombre}. Recibimos tu pago y tu pedido ya está en nuestras manos. Te escribiremos en cada paso hasta que llegue a tu puerta.",
  },
  preparing: {
    subject: "Estamos preparando tu pedido N.º {numero}",
    heading: "Preparando tu pedido",
    intro:
      "{nombre}, estamos revisando, limpiando y empacando tus lentes con cuidado. Muy pronto salen rumbo a ti.",
  },
  shipped: {
    subject: "Tu pedido N.º {numero} va en camino",
    heading: "Tu pedido va en camino",
    intro: "Buenas noticias, {nombre}: tus lentes ya salieron. Con el código de seguimiento puedes ver por dónde vienen.",
  },
  delivered: {
    subject: "Tu pedido N.º {numero} fue entregado",
    heading: "Ya están contigo",
    intro:
      "{nombre}, esperamos que tus lentes nuevos te encanten. Te dejamos algunos consejos para que se mantengan impecables por años.",
  },
  cancelled: {
    subject: "Pedido N.º {numero} cancelado",
    heading: "Tu pedido fue cancelado",
    intro:
      "Hola {nombre}, el pedido N.º {numero} quedó cancelado. Si fue un error o quieres retomarlo, escríbenos y lo resolvemos juntos.",
  },
  sale_notice: {
    subject: "Nueva venta N.º {numero} · {nombre}",
    heading: "Nueva venta",
    intro: "Entró el pedido N.º {numero}. Revisa los datos y prepáralo para despacho.",
  },
};
