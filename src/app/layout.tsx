import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { getSiteSettings } from "@/features/cms/queries";
import "./globals.css";

const LEGACY_FAVICON = "/assets/img/brand/logo-icon.webp";

/** SEO por defecto desde el CMS (/admin/contenido → SEO); cada página puede sobrescribir title/description. */
export async function generateMetadata(): Promise<Metadata> {
  const { brand, seo } = await getSiteSettings();
  return {
    metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
    title: { default: seo.title_default, template: seo.title_template },
    description: seo.description,
    openGraph: { type: "website", locale: "es_CL", siteName: brand.name, images: [seo.og_image] },
    icons: {
      // El ícono de fábrica (anillo dentro de un disco crema) se veía chico en la pestaña: se usa el recortado al anillo.
      icon: brand.favicon_url === LEGACY_FAVICON
        ? [32, 48, 192].map((n) => ({ url: `/icons/favicon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" }))
        : brand.favicon_url,
      apple: "/apple-icon.png",
    },
    // "Agregar a pantalla de inicio" en iPhone: abre sin barra de Safari.
    appleWebApp: { capable: true, title: "Allister", statusBarStyle: "black-translucent" },
  };
}
export const viewport: Viewport = { themeColor: "#151311", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-CL">
      <head>
        <link rel="preconnect" href="https://api.fontshare.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=clash-display@400,500,600&f[]=satoshi@400,500,700&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
