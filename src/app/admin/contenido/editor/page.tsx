import { Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { adminListCollections } from "@/features/catalog/queries";
import { adminLoadContent, adminLoadEditor, adminLoadGlobals } from "@/features/cms/queries";
import { isCmsPage, type CmsPageKey } from "@/features/cms/schemas";
import { ThemeEditor } from "@/features/cms/editor/theme-editor";
import type { LinkTarget } from "@/features/cms/ui/link-picker";

export const metadata = { title: "Personalizar tienda · Admin" };

/** Destinos fijos del selector de enlaces (las colecciones y productos vienen de la BD). */
const STATIC_TARGETS: LinkTarget[] = [
  { group: "Páginas", label: "Portada", href: "/" },
  { group: "Páginas", label: "Catálogo completo", href: "/coleccion" },
  { group: "Páginas", label: "Ofertas", href: "/coleccion?orden=oferta" },
  { group: "Páginas", label: "Nosotros", href: "/nosotros" },
  { group: "Páginas", label: "Envíos y cambios", href: "/envios" },
  { group: "Páginas", label: "Contacto", href: "/contacto" },
  { group: "Páginas", label: "Lookbook", href: "/lookbook" },
  { group: "Páginas", label: "Seguir mi pedido", href: "/pedido" },
  { group: "Páginas", label: "Mi cuenta", href: "/cuenta" },
  { group: "Páginas", label: "Términos y condiciones", href: "/terminos" },
  { group: "Páginas", label: "Política de privacidad", href: "/privacidad" },
  { group: "Tipos", label: "Anteojos de sol", href: "/coleccion?tipo=sol" },
  { group: "Tipos", label: "Anteojos ópticos", href: "/coleccion?tipo=optico" },
  { group: "Tipos", label: "Anteojos de lectura", href: "/coleccion?tipo=lectura" },
];

export default async function ThemeEditorPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const raw = typeof sp.pagina === "string" ? sp.pagina : "home";
  const page: CmsPageKey = isCmsPage(raw) ? raw : "home";

  let data: Awaited<ReturnType<typeof load>> | null = null;
  try {
    data = await load(page);
  } catch (e) {
    console.error("[cms] editor", e instanceof Error ? e.message : e);
  }
  if (!data) {
    return (
      <div className="stack">
        <h1 className="h2">Personalizar tienda</h1>
        <Banner tone="error">No se pudo cargar el editor. Recarga la página; si sigue, revisa la conexión con la base de datos.</Banner>
      </div>
    );
  }
  const { editor, content, globals, collections, targets } = data;
  return (
    <ThemeEditor
      key={page}
      page={page}
      sections={editor.sections}
      publish={editor.publish}
      menus={content.menus}
      globals={globals}
      faqs={content.faqs}
      revisions={content.revisions}
      historySections={content.sections}
      collections={collections.map((c) => ({ value: c.slug, label: c.name }))}
      targets={targets}
      stamp={String(content.revisions[0]?.id ?? 0)}
    />
  );
}

async function load(page: CmsPageKey) {
  const supabase = await createClient();
  const [editor, content, globals, collections, products] = await Promise.all([
    adminLoadEditor(page),
    adminLoadContent(page),
    adminLoadGlobals(),
    adminListCollections(),
    supabase.from("products").select("slug, name, color_label").eq("active", true).order("name").limit(400),
  ]);
  const targets: LinkTarget[] = [
    ...STATIC_TARGETS,
    ...collections.filter((c) => c.active).map((c): LinkTarget => ({ group: "Colecciones", label: c.name, href: `/coleccion?c=${c.slug}`, hint: c.slug })),
    ...(products.data ?? []).map((p): LinkTarget => ({ group: "Productos", label: p.color_label ? `${p.name} · ${p.color_label}` : p.name, href: `/lentes/${p.slug}`, hint: p.slug })),
  ];
  return { editor, content, globals, collections, targets };
}
