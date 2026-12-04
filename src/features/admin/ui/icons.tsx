/* Iconos del panel: trazo de 1.6 px sobre caja de 20 px, misma familia que el resto del sitio. */
import type { ReactNode } from "react";

export type IconName =
  | "home" | "orders" | "products" | "customers" | "store" | "marketing" | "discounts" | "analytics" | "settings"
  | "search" | "bell" | "menu" | "close" | "chevron" | "external" | "plus" | "check" | "truck" | "card" | "user"
  | "mail" | "logout" | "print" | "dots" | "box" | "spark" | "arrow-left" | "arrow-right"
  | "content" | "meta" | "tiktok" | "google";

const PATHS: Record<IconName, ReactNode> = {
  home: <><path d="M3.5 9 10 3.8 16.5 9v7a1 1 0 0 1-1 1h-3.5v-4.5h-4V17H4.5a1 1 0 0 1-1-1Z" /></>,
  orders: <><path d="M4 4.5h12l-1.2 9.2a1.5 1.5 0 0 1-1.5 1.3H6.7a1.5 1.5 0 0 1-1.5-1.3Z" /><path d="M7.5 7.5a2.5 2.5 0 0 0 5 0" /></>,
  products: <><path d="M10 2.8 16.5 6v8L10 17.2 3.5 14V6Z" /><path d="M3.5 6 10 9.2 16.5 6M10 9.2v8" /></>,
  customers: <><circle cx="10" cy="7" r="3" /><path d="M4 16.5c.8-3 3.2-4.5 6-4.5s5.2 1.5 6 4.5" /></>,
  store: <><path d="M3.5 7.5 4.8 3.5h10.4l1.3 4a2.2 2.2 0 0 1-4.3.6 2.2 2.2 0 0 1-4.4 0 2.2 2.2 0 0 1-4.3-.6Z" /><path d="M4.5 9.5v7h11v-7M8.5 16.5v-4h3v4" /></>,
  marketing: <><path d="M3.5 8.5v3h2.5l6 3.5V5L6 8.5Z" /><path d="M14.5 7.5a3.5 3.5 0 0 1 0 5" /></>,
  discounts: <><path d="M3.5 10.6V4.5a1 1 0 0 1 1-1h6.1l6 6a1 1 0 0 1 0 1.4l-5.7 5.7a1 1 0 0 1-1.4 0Z" /><circle cx="7.2" cy="7.2" r="1.1" /></>,
  analytics: <><path d="M3.5 16.5h13" /><path d="M6 13.5V10M10 13.5V5.5M14 13.5V8" /></>,
  settings: <><circle cx="10" cy="10" r="2.4" /><path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4" /></>,
  search: <><circle cx="9" cy="9" r="5" /><path d="m16.5 16.5-3.9-3.9" /></>,
  bell: <><path d="M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5H4Z" /><path d="M8.5 17.2a1.6 1.6 0 0 0 3 0" /></>,
  menu: <><path d="M3.5 6h13M3.5 10h13M3.5 14h13" /></>,
  close: <><path d="m5 5 10 10M15 5 5 15" /></>,
  chevron: <><path d="m7.5 5 5 5-5 5" /></>,
  external: <><path d="M8.5 4.5h-4v11h11v-4" /><path d="M11.5 3.5h5v5M16.5 3.5 9.5 10.5" /></>,
  plus: <><path d="M10 4v12M4 10h12" /></>,
  check: <><path d="m4.5 10.5 3.5 3.5 7.5-8" /></>,
  truck: <><path d="M2.8 5.5h9v8h-9zM11.8 8.5h3l2.4 2.6v2.4h-5.4" /><circle cx="6" cy="14.6" r="1.4" /><circle cx="14.5" cy="14.6" r="1.4" /></>,
  card: <><rect x="2.8" y="4.8" width="14.4" height="10.4" rx="1.6" /><path d="M2.8 8.2h14.4M5.5 12.2h3" /></>,
  user: <><circle cx="10" cy="7" r="3" /><path d="M4 16.5c.8-3 3.2-4.5 6-4.5s5.2 1.5 6 4.5" /></>,
  mail: <><rect x="2.8" y="4.5" width="14.4" height="11" rx="1.6" /><path d="m3.5 5.5 6.5 5 6.5-5" /></>,
  logout: <><path d="M8 4.5H4.5v11H8" /><path d="M11.5 6.5 15 10l-3.5 3.5M15 10H7.5" /></>,
  print: <><path d="M5.5 7.5v-4h9v4" /><rect x="3" y="7.5" width="14" height="6.5" rx="1.4" /><path d="M5.5 12h9v4.5h-9z" /></>,
  dots: <><circle cx="5" cy="10" r="0.9" /><circle cx="10" cy="10" r="0.9" /><circle cx="15" cy="10" r="0.9" /></>,
  box: <><path d="M3.5 6.5 10 3.5l6.5 3v7L10 16.5l-6.5-3Z" /><path d="M3.5 6.5 10 9.5l6.5-3M10 9.5v7" /></>,
  spark: <><path d="M10 3v3.5M10 13.5V17M3 10h3.5M13.5 10H17M5 5l2.3 2.3M12.7 12.7 15 15M5 15l2.3-2.3M12.7 7.3 15 5" /></>,
  "arrow-left": <><path d="M16 10H4.5M9 5.5 4.5 10 9 14.5" /></>,
  "arrow-right": <><path d="M4 10h11.5M11 5.5l4.5 4.5-4.5 4.5" /></>,
  content: <><rect x="3.5" y="3.5" width="13" height="13" rx="2" /><path d="m3.5 13 3.8-3.6 3 2.8 2.2-2 4 3.6" /><circle cx="12.6" cy="7.2" r="1.1" /></>,
  meta: <><path d="M2.8 12.6c0-3.4 1.6-6.1 3.6-6.1 2.6 0 4.6 7 7.2 7 1.5 0 2.4-1.3 2.4-3.1 0-2.6-1.5-3.9-3-3.9-2.4 0-4.4 7-7.4 7-1.6 0-2.8-.6-2.8-.9Z" /></>,
  tiktok: <><path d="M11.5 3.5v9.3a2.7 2.7 0 1 1-2.7-2.7" /><path d="M11.5 3.5c.4 2.1 1.9 3.6 4 3.8" /></>,
  google: <><path d="M16.2 8.6H10v2.9h3.5a3.8 3.8 0 1 1-1.1-4.2" /></>,
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      {PATHS[name]}
    </svg>
  );
}
