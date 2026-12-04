import { adminListCollections, listOptionPresets } from "@/features/catalog/queries";
import { ProductForm } from "@/features/catalog/ui/product-form";

export default async function NewProductPage() {
  const [collections, presets] = await Promise.all([adminListCollections(), listOptionPresets()]);
  return <ProductForm collections={collections} selected={[]} presets={presets} />;
}
