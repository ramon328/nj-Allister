import type { Metadata } from "next";
import { CmsPage } from "@/features/site/cms-page";

export const metadata: Metadata = { title: "Quiénes somos", description: "Allister Eyewear®: anteojos de sol, ópticos y de lectura con materiales de calidad, protección UV y diseño propio. Tienda online en Chile.", alternates: { canonical: "/nosotros" } };

export const revalidate = 300;

/** Contenido editable en Personalizar tienda → página “nosotros”. */
export default function AboutPage() {
  return <CmsPage page="nosotros" />;
}
