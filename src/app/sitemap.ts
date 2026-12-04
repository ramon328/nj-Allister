import type { MetadataRoute } from "next";
import { createPublicClient } from "@/lib/supabase/server";
import { absUrl } from "@/features/seo/schema";

// Productos y colecciones cambian desde el admin: se regenera como mucho cada hora.
export const revalidate = 3600;

/** Páginas públicas indexables. Fuera: admin, cuenta, checkout, carrito, pedido, api, login. */
const STATIC_PAGES: { path: string; changeFrequency: "daily" | "weekly" | "monthly" | "yearly"; priority: number }[] = [
  { path: "/lookbook", changeFrequency: "monthly", priority: 0.5 },
  { path: "/promocion-2x1", changeFrequency: "weekly", priority: 0.6 },
  { path: "/nosotros", changeFrequency: "yearly", priority: 0.4 },
  { path: "/envios", changeFrequency: "yearly", priority: 0.4 },
  { path: "/contacto", changeFrequency: "yearly", priority: 0.4 },
  { path: "/terminos", changeFrequency: "yearly", priority: 0.2 },
  { path: "/privacidad", changeFrequency: "yearly", priority: 0.2 },
];
const KINDS = ["sol", "optico", "lectura"] as const;

const latest = (dates: string[]) => dates.reduce<string | undefined>((max, d) => (!max || d > max ? d : max), undefined);

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const supabase = createPublicClient();
  const [{ data: products }, { data: collections }] = await Promise.all([
    supabase.from("products").select("slug, updated_at").eq("active", true).order("updated_at", { ascending: false }),
    supabase.from("collections").select("slug, updated_at").eq("active", true).order("sort"),
  ]);
  const catalogUpdated = latest([...(products ?? []), ...(collections ?? [])].map((r) => r.updated_at));

  return [
    { url: absUrl("/"), lastModified: catalogUpdated, changeFrequency: "daily", priority: 1 },
    { url: absUrl("/coleccion"), lastModified: catalogUpdated, changeFrequency: "daily", priority: 0.9 },
    ...(collections ?? []).map((c) => ({ url: absUrl(`/coleccion?c=${encodeURIComponent(c.slug)}`), lastModified: c.updated_at, changeFrequency: "weekly" as const, priority: 0.8 })),
    ...KINDS.map((k) => ({ url: absUrl(`/coleccion?tipo=${k}`), lastModified: catalogUpdated, changeFrequency: "weekly" as const, priority: 0.7 })),
    ...(products ?? []).map((p) => ({ url: absUrl(`/lentes/${p.slug}`), lastModified: p.updated_at, changeFrequency: "weekly" as const, priority: 0.7 })),
    ...STATIC_PAGES.map((s) => ({ url: absUrl(s.path), changeFrequency: s.changeFrequency, priority: s.priority })),
  ];
}
