import type { NextConfig } from "next";
import { readFileSync } from "node:fs";

// Versión del runtime WASM de MediaPipe: scripts/copy-mediapipe.mjs lo copia a
// public/vendor/mediapipe/<versión>/ y el probador lo pide en esa ruta.
const MEDIAPIPE_VERSION: string = JSON.parse(readFileSync("node_modules/@mediapipe/tasks-vision/package.json", "utf8")).version;

const supabaseHost = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  env: { NEXT_PUBLIC_MEDIAPIPE_VERSION: MEDIAPIPE_VERSION },
  reactStrictMode: true,
  experimental: { serverActions: { bodySizeLimit: "40mb" } },
  outputFileTracingIncludes: { "/tarjeta.pkpass": ["./src/features/card/pass/**/*"] },
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 90],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048],
    remotePatterns: [
      { protocol: "https", hostname: "cdn.shopify.com" },
      { protocol: "https", hostname: "allister-eyewear.com" },
      ...(supabaseHost ? [{ protocol: "https" as const, hostname: supabaseHost }] : []),
    ],
  },
  // URLs de la tienda anterior (Shopify): al apuntar el dominio aquí, los enlaces viejos siguen funcionando.
  async redirects() {
    return [
      { source: "/products/:handle", destination: "/lentes/:handle", permanent: true },
      { source: "/collections/all", destination: "/coleccion", permanent: true },
      { source: "/collections/:c", destination: "/coleccion?c=:c", permanent: true },
      { source: "/pages/galeria", destination: "/lookbook", permanent: true },
      { source: "/pages/promocion-2x1-anteojos", destination: "/promocion-2x1", permanent: true },
      { source: "/pages/quines-somos", destination: "/nosotros", permanent: true },
      { source: "/pages/contact", destination: "/contacto", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
      {
        // Vista previa del editor "Personalizar tienda": con la cookie de Draft Mode (solo la activa
        // un admin) el sitio público se deja enmarcar SOLO por el mismo origen. Panel, API y login
        // siguen con DENY. Sin la cookie aplica el DENY de arriba (el último que calza gana).
        source: "/((?!admin|api|login).*)",
        has: [{ type: "cookie", key: "__prerender_bypass" }],
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
      {
        // /tarjeta usa la cámara para el recolector de proveedores (el resto del sitio la bloquea).
        source: "/tarjeta",
        headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" }],
      },
      {
        // El probador virtual usa la cámara frontal (solo en el equipo, no se sube nada).
        source: "/probador/:slug",
        headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" }],
      },
      {
        // Versionado por carpeta: cambia la ruta al actualizar MediaPipe.
        source: "/vendor/mediapipe/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // Modelo de la cara, luz de estudio y .glb locales. Sin immutable: un
        // .glb regenerado conserva el nombre.
        source: "/models/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        // Sin el tipo correcto iOS baja el archivo a Archivos en vez de abrir Contactos.
        source: "/tarjeta.vcf",
        headers: [
          { key: "Content-Type", value: "text/vcard; charset=utf-8" },
          { key: "Content-Disposition", value: 'inline; filename="allister-eyewear.vcf"' },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
      {
        source: "/assets/(.*)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
