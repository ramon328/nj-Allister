import type { IconName } from "./icons";

/** Arquitectura del panel, en el orden de Shopify. `match` = prefijos de ruta que marcan el ítem. */
export type NavLeaf = { label: string; href: string; match: string[] };
export type NavItem = NavLeaf & { icon: IconName; badge?: "toFulfil"; children?: NavLeaf[] };

export const NAV: NavItem[] = [
  { label: "Inicio", href: "/admin", icon: "home", match: [] },
  {
    label: "Pedidos", href: "/admin/pedidos", icon: "orders", match: ["/admin/pedidos"], badge: "toFulfil",
  },
  {
    label: "Productos", href: "/admin/productos", icon: "products", match: ["/admin/productos"],
    children: [
      { label: "Colecciones", href: "/admin/colecciones", match: ["/admin/colecciones"] },
      { label: "Inventario", href: "/admin/productos/inventario", match: ["/admin/productos/inventario"] },
      { label: "Importar", href: "/admin/productos/importar", match: ["/admin/productos/importar"] },
    ],
  },
  { label: "Clientes", href: "/admin/clientes", icon: "customers", match: ["/admin/clientes"] },
  {
    label: "Crecimiento", href: "/admin/canales", icon: "marketing", match: ["/admin/canales"],
    children: [
      { label: "Calendario", href: "/admin/canales/calendario", match: ["/admin/canales/calendario"] },
      { label: "Contenido social", href: "/admin/canales/social", match: ["/admin/canales/social"] },
      { label: "Seguimiento", href: "/admin/canales#seguimiento", match: [] },
    ],
  },
  { label: "Descuentos", href: "/admin/descuentos", icon: "discounts", match: ["/admin/descuentos"] },
  {
    label: "Contenido", href: "/admin/contenido?tab=menu", icon: "content", match: ["/admin/contenido"],
    children: [
      { label: "Menú y footer", href: "/admin/contenido?tab=menu", match: [] },
      { label: "Preguntas frecuentes", href: "/admin/contenido?tab=faq", match: [] },
      { label: "SEO", href: "/admin/contenido?tab=seo", match: [] },
    ],
  },
  { label: "Informes y estadísticas", href: "/admin/analiticas", icon: "analytics", match: ["/admin/analiticas"] },
];

/** "Canales de ventas", como en Shopify: la tienda online y las redes donde se vende. */
export const NAV_CHANNELS: NavItem[] = [
  {
    label: "Tienda online", href: "/admin/contenido/editor", icon: "store", match: ["/admin/contenido/editor"],
    children: [
      { label: "Personalizar", href: "/admin/contenido/editor", match: [] },
      { label: "Preferencias", href: "/admin/configuracion/tienda", match: [] },
    ],
  },
  { label: "Facebook & Instagram", href: "/admin/canales/meta", icon: "meta", match: ["/admin/canales/meta"] },
  { label: "TikTok", href: "/admin/canales/tiktok", icon: "tiktok", match: ["/admin/canales/tiktok"] },
  { label: "Google", href: "/admin/canales/google", icon: "google", match: ["/admin/canales/google"] },
];

export const NAV_FOOT: NavItem = { label: "Configuración", href: "/admin/configuracion", icon: "settings", match: [] };

/** Al entrar a Configuración el menú lateral cambia a esta lista, como en Shopify. */
export const NAV_SETTINGS: NavItem[] = [
  { label: "General", href: "/admin/configuracion", icon: "settings", match: ["/admin/configuracion"] },
  { label: "Pagos", href: "/admin/pagos", icon: "card", match: ["/admin/pagos", "/admin/mercadopago"] },
  { label: "Notificaciones", href: "/admin/correo", icon: "mail", match: ["/admin/correo"] },
  { label: "Detalles de la tienda", href: "/admin/configuracion/tienda", icon: "store", match: ["/admin/configuracion/tienda"] },
];

/** ¿La ruta es una pantalla de Configuración? */
export function isSettingsPath(path: string): boolean {
  const leaf = currentLeaf(path);
  return leaf !== null && NAV_SETTINGS.includes(leaf as NavItem);
}

/** El ítem más específico que coincide con la ruta (prefijo por segmento). "/admin" solo exacto. */
export function currentLeaf(path: string): NavLeaf | null {
  if (path === "/admin") return NAV[0];
  let best: { leaf: NavLeaf; len: number } | null = null;
  const all: NavLeaf[] = [...NAV, ...NAV_CHANNELS, ...NAV_SETTINGS].flatMap((i) => [i, ...(i.children ?? [])]);
  for (const leaf of all) {
    for (const m of leaf.match) {
      if ((path === m || path.startsWith(`${m}/`)) && (!best || m.length > best.len)) best = { leaf, len: m.length };
    }
  }
  return best?.leaf ?? null;
}
