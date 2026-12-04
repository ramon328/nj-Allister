import type { Metadata } from "next";
import { CmsPage } from "@/features/site/cms-page";

export const metadata: Metadata = { title: "Política de privacidad", description: "Cómo Allister Eyewear trata tus datos personales conforme a la Ley 19.628 y la Ley 21.719.", alternates: { canonical: "/privacidad" } };

export const revalidate = 300;

/** Contenido editable en Personalizar tienda → página “privacidad”. */
export default function PrivacyPage() {
  return <CmsPage page="privacidad" />;
}
