// Datos de ejemplo para vistas previas (panel /admin/correo y /api/dev/mail-preview).
import type { MailBrand, OrderMailData } from "../types";

/** Marca por defecto. Única función de las plantillas que lee variables de entorno. */
export function sampleBrand(): MailBrand {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://allister-eyewear.com").replace(/\/+$/, "");
  return {
    siteUrl,
    logoUrl: `${siteUrl}/assets/web/logo.png`,
    storeName: "Allister Eyewear",
    replyTo: "contacto@allister-eyewear.com",
    whatsapp: process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "56950006843",
    address: "Av. Sergio Viera de Mello 4524, Macul, Santiago",
    instagramUrl: "https://www.instagram.com/allistereyewear",
  };
}

/** Pedido ficticio realista con 2 productos del catálogo (fotos del CDN de la tienda). */
export function sampleOrderMailData(): OrderMailData {
  const site = sampleBrand().siteUrl;
  const orderId = "8f3c2a71-5d4e-4b9a-9c1f-2e6b7a0d4c18";
  return {
    orderId,
    number: 1042,
    createdAt: "2026-11-28T15:42:00.000Z",
    customerName: "Camila Rojas Fuentes",
    customerEmail: "camila.rojas@example.com",
    customerPhone: "+56 9 8765 4321",
    items: [
      {
        name: "Jane",
        sku: "B009",
        variantLabel: "Black Gold · Óptico",
        quantity: 1,
        unitPriceClp: 69900,
        imageUrl: "https://cdn.shopify.com/s/files/1/0897/2658/3100/files/CAAEDBD4-2A0C-4F03-BA59-50D4651D90A6.jpg?v=1778196489",
      },
      {
        name: "Sonic",
        sku: "B166",
        variantLabel: "Black · Anti Blue Light",
        quantity: 2,
        unitPriceClp: 39900,
        imageUrl: "https://cdn.shopify.com/s/files/1/0897/2658/3100/files/42FCE20F-B5C3-439A-A6C3-2997447C4851.jpg?v=1778194820",
      },
    ],
    subtotalClp: 149700,
    discountClp: 15000,
    shippingClp: 0,
    totalClp: 134700,
    address: { street: "Av. Providencia", number: "1208", apartment: "Depto. 504", comuna: "Providencia", region: "Región Metropolitana" },
    tracking: "BX-7781 2034 CL",
    paymentLabel: "Flow · Webpay",
    orderUrl: `${site}/pedido/${orderId}`,
    adminUrl: `${site}/admin/pedidos/${orderId}`,
  };
}
