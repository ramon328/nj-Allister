import { loadFeed, toTikTokCsv } from "@/features/seo/feed";

// Se regenera como mucho cada hora (ISR): TikTok lo descarga según la programación del catálogo.
export const dynamic = "force-static";
export const revalidate = 3600;

export async function GET() {
  const { items } = await loadFeed();
  return new Response(toTikTokCsv(items), {
    headers: { "content-type": "text/csv; charset=utf-8" },
  });
}
