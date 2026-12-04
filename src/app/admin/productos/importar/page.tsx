import Link from "next/link";
import { adminListCollections } from "@/features/catalog/queries";
import { ProductImporter } from "@/features/catalog/ui/importer";
import type { ExistingProduct } from "@/features/catalog/import/shared";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Importar productos · Admin" };
// La lectura con IA de PDF/Word puede tardar; las acciones de esta página heredan este límite.
export const maxDuration = 60;

export default async function ImportProductsPage() {
  const supabase = await createClient();
  const [collections, { data }] = await Promise.all([
    adminListCollections(),
    supabase.from("products").select("id, sku, name, slug, price_clp, compare_price_clp, stock, active, image_url").limit(5000),
  ]);
  const existing: ExistingProduct[] = data ?? [];
  return (
    <div className="stack">
      <div className="order__head">
        <h1 className="h2">Importar productos</h1>
        <Link href="/admin/productos" className="link-underline">Volver a productos</Link>
      </div>
      <p>Sube una planilla, PDF, Word o fotos. Revisa la vista previa, corrige lo que haga falta y aprueba: recién ahí se crean los productos o se actualizan stock y precios (por SKU).</p>
      <ProductImporter existing={existing} collections={collections} />
    </div>
  );
}
