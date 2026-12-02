import { loadFeed, toGoogleXml } from "@/features/seo/feed";

// Se regenera como mucho cada hora (ISR): Merchant Center lo descarga una vez al día.
export const dynamic = "force-static";
export const revalidate = 3600;

export async function GET() {
  const { items } = await loadFeed();
  return new Response(toGoogleXml(items), {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
}
