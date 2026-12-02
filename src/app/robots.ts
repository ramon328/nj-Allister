import type { MetadataRoute } from "next";
import { absUrl } from "@/features/seo/schema";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/", "/cuenta", "/checkout", "/carrito", "/pedido", "/login", "/auth/"] }],
    sitemap: absUrl("/sitemap.xml"),
  };
}
