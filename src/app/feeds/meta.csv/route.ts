import { loadFeed, toMetaCsv } from "@/features/seo/feed";

// Se regenera como mucho cada hora (ISR): Commerce Manager lo descarga según su programación.
export const dynamic = "force-static";
export const revalidate = 3600;

export async function GET() {
  const { items } = await loadFeed();
  return new Response(toMetaCsv(items), {
    headers: { "content-type": "text/csv; charset=utf-8" },
  });
}
