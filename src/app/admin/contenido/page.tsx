import { redirect } from "next/navigation";
import { Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminLoadContent } from "@/features/cms/queries";
import { BrandPanel, FaqPanel, HistoryPanel, MenusPanel, SeoPanel } from "@/features/cms/ui/panels";

export const metadata = { title: "Contenido del sitio (avanzado) · Admin" };

/** Formularios clásicos: respaldo "Avanzado". La edición normal es el editor visual. */
const TABS = [
  { key: "menu", label: "Menú y footer" },
  { key: "faq", label: "Preguntas frecuentes" },
  { key: "marca", label: "Marca y contacto" },
  { key: "seo", label: "SEO" },
  { key: "historial", label: "Historial" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function ContentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const tab: Tab | undefined = TABS.find((t) => t.key === sp.tab)?.key;
  // Sin pestaña (o la antigua "portada"): el editor visual es la puerta de entrada.
  if (!tab) redirect("/admin/contenido/editor");

  let content: Awaited<ReturnType<typeof adminLoadContent>> | null = null;
  let loadError = false;
  try {
    content = await adminLoadContent("home");
  } catch (e) {
    console.error("[cms] admin", e instanceof Error ? e.message : e);
    loadError = true;
  }

  return (
    <div className="stack">
      <div className="apage-head">
        <div>
          <h1 className="h2">Contenido del sitio <small className="muted">· avanzado</small></h1>
          <p className="muted">Formularios clásicos. Para ver los cambios en vivo sobre la tienda usa el editor visual.</p>
        </div>
        <a href="/admin/contenido/editor" className="btn btn--dark btn--sm"><span>Abrir Personalizar tienda</span></a>
      </div>
      <nav className="chips chips--scroll cms-tabs" aria-label="Contenido">
        {TABS.map((t) => (
          <a key={t.key} href={`/admin/contenido?tab=${t.key}`} className={`chip${t.key === tab ? " is-on" : ""}`} aria-current={t.key === tab ? "page" : undefined}>{t.label}</a>
        ))}
      </nav>
      {loadError || !content ? (
        <Banner tone="error">No se pudo cargar el contenido. Recarga la página; si sigue, revisa la conexión con la base de datos.</Banner>
      ) : tab === "menu" ? (
        <MenusPanel menus={content.menus} />
      ) : tab === "faq" ? (
        <FaqPanel faqs={content.faqs} />
      ) : tab === "marca" ? (
        <BrandPanel settings={content.settings} />
      ) : tab === "seo" ? (
        <SeoPanel settings={content.settings} />
      ) : (
        <HistoryPanel revisions={content.revisions} sections={content.sections} faqs={content.faqs} />
      )}
    </div>
  );
}
