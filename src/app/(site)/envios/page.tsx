import type { Metadata } from "next";
import { CmsPage } from "@/features/site/cms-page";

export const metadata: Metadata = { title: "Envíos y cambios", description: "Despacho a todo Chile desde Santiago, gratis sobre el monto mínimo. Plazos por región, cambios dentro de 10 días y 3 años de garantía.", alternates: { canonical: "/envios" } };

export const revalidate = 300;

/** Contenido editable en Personalizar tienda → página “envios”. */
export default function ShippingPage() {
  return <CmsPage page="envios" />;
}
