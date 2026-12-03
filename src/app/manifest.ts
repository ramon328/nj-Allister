import type { MetadataRoute } from "next";

/** Permite instalar la tienda como app (escritorio del PC y pantalla de inicio del teléfono). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Allister Eyewear",
    short_name: "Allister",
    description: "Anteojos de sol, ópticos y de lectura. Compra en la tienda oficial de Allister Eyewear.",
    lang: "es-CL",
    start_url: "/?utm_source=app",
    scope: "/",
    display: "standalone",
    background_color: "#f4efe7",
    theme_color: "#151311",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Colección", url: "/coleccion" },
      { name: "Ofertas", url: "/coleccion?orden=oferta" },
      { name: "Seguir mi pedido", url: "/pedido" },
    ],
  };
}
