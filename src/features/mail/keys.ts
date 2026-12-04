import type { MailTemplateKey, OrderMailKind } from "./types";

/** Constantes compartidas (servidor y panel). */
export const ORDER_MAIL_KINDS: OrderMailKind[] = ["received", "paid", "preparing", "shipped", "delivered", "cancelled"];
export const MAIL_TEMPLATE_KEYS: MailTemplateKey[] = [...ORDER_MAIL_KINDS, "sale_notice"];

export const MAIL_TEMPLATE_INFO: Record<MailTemplateKey, { label: string; when: string; audience: "cliente" | "interno" }> = {
  received: { label: "Compra recibida", when: "Al crear el pedido, pendiente de pago (incluye el link para pagar).", audience: "cliente" },
  paid: { label: "Pago confirmado", when: "Cuando Flow confirma el pago o un superadmin lo marca pagado.", audience: "cliente" },
  preparing: { label: "Preparando", when: "Al pasar el pedido a Preparando.", audience: "cliente" },
  shipped: { label: "Enviado", when: "Al pasar a Enviado (incluye el N° de seguimiento).", audience: "cliente" },
  delivered: { label: "Entregado", when: "Al pasar a Entregado.", audience: "cliente" },
  cancelled: { label: "Cancelado", when: "Al cancelar (cliente, panel o vencimiento de 48 h).", audience: "cliente" },
  sale_notice: { label: "Aviso de venta", when: "Aviso interno a los destinatarios cuando un pedido queda pagado.", audience: "interno" },
};

export function isMailTemplateKey(v: unknown): v is MailTemplateKey {
  return typeof v === "string" && (MAIL_TEMPLATE_KEYS as string[]).includes(v);
}
