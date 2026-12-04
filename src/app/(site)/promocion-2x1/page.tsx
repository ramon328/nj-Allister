import type { Metadata } from "next";
import { CmsPage } from "@/features/site/cms-page";

export const metadata: Metadata = { title: "Promoción 2x1 en anteojos", description: "2x1 en anteojos Allister: combina colecciones, agrega dos al carro y lleva gratis el de menor precio. Sin código. Envío gratis a todo Chile.", alternates: { canonical: "/promocion-2x1" } };

export const revalidate = 300;

/** Contenido editable en Personalizar tienda → página “Promoción 2x1”. */
export default function Promo2x1Page() {
  return <CmsPage page="promocion-2x1" />;
}
