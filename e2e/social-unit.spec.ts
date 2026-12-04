import { test, expect } from "@playwright/test";
import { badgeFor, cleanMetrics, formatCompact, headlineViews, matchProducts, parsePermalink, rankFame, uploadType, viewsSuffix, type MatchProduct } from "@/features/social/shared";
import { igMediaInsights, mapAd, mapIgMedia } from "@/lib/meta/social";
import type { MetaConfig } from "@/lib/meta/graph";

/** Contenido social: reglas puras (cifras, enlaces, sugerencia de productos, "más famoso") y mapeo de Meta con fetch simulado. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const CATALOG: MatchProduct[] = [
  { id: "a", name: "Aviador Clásico", sku: "AL-AV01-NG", model_code: "AV01", color_label: "Negro" },
  { id: "b", name: "Aviador Clásico", sku: "AL-AV01-DO", model_code: "AV01", color_label: "Dorado" },
  { id: "c", name: "Cat Eye Milano", sku: "AL-CM22", model_code: "CM22", color_label: "Carey" },
  { id: "d", name: "Lectura Blue Light", sku: "LB-100", model_code: null, color_label: null },
];

test.describe("formatCompact (es-CL)", () => {
  test("miles y millones con un decimal, sin ,0", () => {
    expect(formatCompact(1_200_000)).toBe("1,2 M");
    expect(formatCompact(1_000_000)).toBe("1 M");
    expect(formatCompact(12_400)).toBe("12,4 mil");
    expect(formatCompact(1_000)).toBe("1 mil");
    expect(formatCompact(999_960)).toBe("1 M");
    expect(formatCompact(950)).toBe("950");
    expect(formatCompact(0)).toBe("0");
    expect(formatCompact(Number.NaN)).toBe("0");
  });
  test("viewsSuffix y headlineViews eligen la mejor cifra", () => {
    expect(viewsSuffix({ views: 1_250_000, likes: 3 })).toBe("1,3 M vistas");
    expect(viewsSuffix({ plays: 5400 })).toBe("5,4 mil vistas");
    expect(viewsSuffix({ likes: 320 })).toBe("320 me gusta");
    expect(viewsSuffix({})).toBe("");
    expect(headlineViews({ reach: 10, likes: 99 })).toBe(10);
  });
});

test.describe("cleanMetrics", () => {
  test("solo claves conocidas, números ≥ 0; acepta texto con puntos de miles", () => {
    expect(cleanMetrics({ views: "1.200.000", likes: 15.6, hack: 9, comments: -2, roas: 3.456, shares: "x" })).toEqual({ views: 1_200_000, likes: 16, roas: 3.46 });
    expect(cleanMetrics(null)).toEqual({});
  });
});

test.describe("parsePermalink", () => {
  test("acepta Instagram/TikTok/Facebook https y limpia parámetros", () => {
    const ig = parsePermalink("https://www.instagram.com/reel/C1abc/?igsh=xyz");
    expect(ig).toEqual({ ok: true, url: "https://www.instagram.com/reel/C1abc/", source: "instagram", label: "Ver en Instagram" });
    expect(parsePermalink("https://www.tiktok.com/@allister/video/123").ok).toBe(true);
    expect(parsePermalink("https://fb.watch/abc/").ok).toBe(true);
  });
  test("rechaza http, otros dominios, credenciales y javascript:", () => {
    expect(parsePermalink("http://instagram.com/p/1").ok).toBe(false);
    expect(parsePermalink("https://instagram.com.evil.cl/p/1").ok).toBe(false);
    expect(parsePermalink("https://user:pw@instagram.com/p/1").ok).toBe(false);
    expect(parsePermalink("javascript:alert(1)").ok).toBe(false);
  });
});

test.describe("matchProducts (texto del post → producto)", () => {
  test("SKU exacto gana", () => {
    const hits = matchProducts("Nuevo drop 🔥 AL-AV01-DO disponible", CATALOG);
    expect(hits[0].id).toBe("b");
    expect(hits[0].why).toContain("SKU");
  });
  test("nombre + color desempata entre colores del mismo modelo", () => {
    const hits = matchProducts("Nuestro aviador clásico en negro es el más pedido", CATALOG);
    expect(hits[0].id).toBe("a");
    expect(hits.map((h) => h.id)).toContain("b");
  });
  test("hashtag pegado y sin tildes", () => {
    expect(matchProducts("#CatEyeMilano para el verano ☀️", CATALOG)[0]?.id).toBe("c");
    expect(matchProducts("Los AVIADOR CLASICO de siempre", CATALOG)[0]?.id).toMatch(/^[ab]$/);
  });
  test("tolera un typo en palabras largas", () => {
    expect(matchProducts("milanno cat eye", CATALOG)[0]?.id).toBe("c");
  });
  test("texto sin relación no sugiere nada", () => {
    expect(matchProducts("Feliz año nuevo a todos 🎉", CATALOG)).toEqual([]);
    expect(matchProducts("", CATALOG)).toEqual([]);
  });
  test("máximo n resultados", () => {
    expect(matchProducts("aviador clásico negro dorado AV01 CM22", CATALOG, 2).length).toBe(2);
  });
});

test.describe("rankFame y distintivo", () => {
  const posts = [
    { id: "p1", metrics: { views: 50_000 }, productIds: ["a"] },
    { id: "p2", metrics: { views: 1_200_000 }, productIds: ["b", "c"] },
    { id: "p3", metrics: { views: 80_000 }, productIds: ["a"] },
    { id: "p4", metrics: {}, productIds: ["d"] },
  ];
  test("global y por producto", () => {
    const f = rankFame(posts);
    expect(f.get("p2")?.global).toBe(true);
    expect(f.get("p1")?.global).toBe(false);
    expect(f.get("p3")?.productTop).toEqual(["a"]);
    expect(f.get("p1")?.productTop).toEqual([]);
    expect(f.get("p2")?.productTop.sort()).toEqual(["b", "c"]);
    expect(f.get("p4")?.productTop).toEqual([]);
  });
  test("texto: el del admin manda; si no, automático", () => {
    const f = rankFame(posts);
    expect(badgeFor({ badge_text: "", metrics: {}, media_type: "video" }, f.get("p2"), "b")).toBe("Este es el lente de nuestro reel más famoso");
    expect(badgeFor({ badge_text: "", metrics: {}, media_type: "video" }, f.get("p3"), "a")).toBe("Visto en nuestro reel más visto");
    expect(badgeFor({ badge_text: "", metrics: {}, media_type: "image" }, f.get("p1"), "a")).toBe("Visto en nuestro post");
    expect(badgeFor({ badge_text: "  El favorito del verano ", metrics: {}, media_type: "video" }, f.get("p2"))).toBe("El favorito del verano");
  });
});

test.describe("uploadType", () => {
  test("video y fotos aceptados; el resto no", () => {
    expect(uploadType("reel.MOV", "")).toEqual({ kind: "video", ext: "mov", mime: "video/quicktime" });
    expect(uploadType("a.jpeg", "image/jpeg")?.kind).toBe("image");
    expect(uploadType("a.gif", "image/gif")).toBeNull();
    expect(uploadType("a.exe", "")).toBeNull();
  });
});

test.describe("Meta → publicaciones", () => {
  test("mapIgMedia: reel, carrusel y foto", () => {
    const reel = mapIgMedia({ id: "1", media_type: "VIDEO", media_url: "https://v/1.mp4", thumbnail_url: "https://t/1.jpg", caption: "AV01", like_count: 5, comments_count: 2, permalink: "https://www.instagram.com/reel/x/" });
    expect(reel).toMatchObject({ externalId: "ig_1", mediaType: "video", videoUrl: "https://v/1.mp4", thumbUrl: "https://t/1.jpg", metrics: { likes: 5, comments: 2 } });
    const car = mapIgMedia({ id: "2", media_type: "CAROUSEL_ALBUM", children: { data: [{ media_type: "IMAGE", media_url: "https://i/a.jpg" }, { media_type: "IMAGE", media_url: "https://i/b.jpg" }] } });
    expect(car.mediaType).toBe("carousel");
    expect(car.imageUrls).toHaveLength(2);
    expect(mapIgMedia({ id: "3", media_type: "IMAGE", media_url: "https://i/c.jpg" }).imageUrls).toEqual(["https://i/c.jpg"]);
  });
  test("mapAd: texto, video y métricas de 30 días", () => {
    const ad = mapAd({
      id: "9",
      name: "Campaña verano",
      creative: { body: "Aviador Clásico 2x1", video_id: "77", thumbnail_url: "https://t/ad.jpg" },
      insights: { data: [{ spend: "10000", actions: [{ action_type: "purchase", value: "4" }], action_values: [{ action_type: "purchase", value: "60000" }] }] },
    });
    expect(ad).toMatchObject({ externalId: "ad_9", source: "meta_ad", mediaType: "video", videoId: "77", metrics: { ad_spend: 10000, ad_purchases: 4, roas: 6 } });
    expect(ad.caption).toContain("Aviador Clásico");
  });
  test("igMediaInsights: si views no existe en la versión, prueba plays", async () => {
    const cfg: MetaConfig = { appId: "1", appSecret: "s", version: "v21.0" };
    const original = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const metric = url.searchParams.get("metric") ?? "";
      asked.push(metric);
      if (metric.startsWith("views")) return new Response(JSON.stringify({ error: { code: 100, message: "metric invalid" } }), { status: 400 });
      return new Response(JSON.stringify({ data: [{ name: "plays", values: [{ value: 1200 }] }, { name: "saved", values: [{ value: 7 }] }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const m = await igMediaInsights(cfg, "tok", "123", true);
      expect(m).toEqual({ plays: 1200, saves: 7 });
      expect(asked).toEqual(["views,reach,saved,shares", "plays,reach,saved,shares"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});
