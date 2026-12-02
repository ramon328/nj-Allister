import { Home } from "./home";
import { loadPageContext } from "./page-data";
import { getPageSections } from "@/features/cms/queries";
import type { TokenVars } from "@/features/cms/tokens";

/** Página de contenido armada con secciones del CMS (Nosotros, Envíos, Términos, Privacidad). */
export async function CmsPage({ page, vars }: { page: string; vars?: TokenVars }) {
  const { sections, preview } = await getPageSections(page);
  const ctx = await loadPageContext(sections, vars);
  return <Home sections={sections} ctx={ctx} variant="inner" preview={preview} />;
}
