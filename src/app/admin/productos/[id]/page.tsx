import { notFound } from "next/navigation";
import { z } from "zod";
import { adminGetProduct, adminListCollections, adminProductNeighbors, listOptionPresets, productCollections } from "@/features/catalog/queries";
import { ProductForm } from "@/features/catalog/ui/product-form";
import { getSessionProfile } from "@/lib/auth/session";

type SP = Record<string, string | string[] | undefined>;

export default async function EditProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(id).success) notFound();
  const [product, collections, selected, me, presets] = await Promise.all([adminGetProduct(id), adminListCollections(), productCollections(id), getSessionProfile(), listOptionPresets()]);
  if (!product) notFound();
  const neighbors = await adminProductNeighbors(product.sku);
  return <ProductForm key={product.id} product={product} collections={collections} selected={selected} presets={presets} neighbors={neighbors} created={sp.ok === "1"} canDelete={me?.role === "superadmin"} />;
}
