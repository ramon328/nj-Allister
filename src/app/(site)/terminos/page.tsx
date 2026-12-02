import type { Metadata } from "next";
import { CmsPage } from "@/features/site/cms-page";
import { LEGAL_VERSION } from "@/features/orders/schemas";

export const metadata: Metadata = { title: "Términos y condiciones", description: "Términos y condiciones de compra en Allister Eyewear: pedidos, pagos, despacho, cambios, devoluciones y garantía.", alternates: { canonical: "/terminos" } };

export const revalidate = 300;

/** Contenido editable en Personalizar tienda → página “terminos”. */
export default function TermsPage() {
  return <CmsPage page="terminos" vars={{ version_legal: LEGAL_VERSION }} />;
}
