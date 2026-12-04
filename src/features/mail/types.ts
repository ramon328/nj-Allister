// Contrato compartido entre el envío (Gmail API + panel /admin/correo) y las plantillas.
// Las plantillas son funciones puras: reciben datos ya cargados y devuelven asunto + HTML + texto.

/** Correos al cliente según el estado del pedido. */
export type OrderMailKind =
  | "received" // compra creada, pendiente de pago (incluye link para pagar)
  | "paid" // pago confirmado
  | "preparing" // en preparación
  | "shipped" // enviado / en camino (con seguimiento si existe)
  | "delivered" // entregado
  | "cancelled"; // cancelado

/** Quién envía los correos al cliente (mail_settings.provider). */
export type MailProvider = "gmail" | "klaviyo";

/** Todo lo que se puede configurar como plantilla en el panel. */
export type MailTemplateKey = OrderMailKind | "sale_notice";

export type MailAddress = {
  street: string | null;
  number: string | null;
  apartment: string | null;
  comuna: string | null;
  region: string | null;
};

export type MailItem = {
  name: string;
  sku: string | null;
  variantLabel: string | null;
  quantity: number;
  unitPriceClp: number;
  /** URL absoluta https de la foto (o null). */
  imageUrl: string | null;
  /** URL absoluta de la ficha del producto (Klaviyo; opcional). */
  productUrl?: string | null;
};

export type OrderMailData = {
  orderId: string;
  number: number;
  createdAt: string; // ISO
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  items: MailItem[];
  subtotalClp: number;
  discountClp: number;
  /** Qué descuento se aplicó: "2x1 aplicado", "Código HOLA10"… (null = "Descuento"). */
  discountLabel?: string | null;
  shippingClp: number;
  totalClp: number;
  address: MailAddress;
  tracking: string | null;
  /** Medio de pago legible, p. ej. "Flow · Webpay". */
  paymentLabel: string | null;
  /** Link del cliente al pedido (pagar/seguir). */
  orderUrl: string;
  /** Link al pedido en el panel (solo aviso interno). */
  adminUrl: string;
};

/** Datos de marca/negocio inyectados en todas las plantillas (editables en /admin/correo). */
export type MailBrand = {
  siteUrl: string; // https://… sin slash final
  logoUrl: string; // URL absoluta https (PNG) para clientes de correo
  storeName: string; // "Allister Eyewear"
  replyTo: string | null;
  whatsapp: string | null; // solo dígitos, p. ej. 56950006843
  address: string | null; // dirección física para el pie
  instagramUrl: string | null;
};

/** Textos editables por plantilla en el panel. Vacío/undefined = texto por defecto de la plantilla. */
export type MailTemplateOverrides = {
  subject?: string; // admite {numero} y {nombre}
  heading?: string;
  intro?: string;
};

export type RenderedMail = { subject: string; html: string; text: string };
