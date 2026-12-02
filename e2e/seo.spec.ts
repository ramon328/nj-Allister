import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

/** SEO técnico y feeds de catálogo. Solo lectura: no crea ni modifica nada. */
test.describe("SEO y feeds", () => {
  test.skip(({ isMobile }) => isMobile, "Pruebas HTTP: basta una vez.");
  test.describe.configure({ timeout: 180_000 });

  /** Parsea con el DOMParser del navegador: devuelve el error de parseo o null. */
  async function xmlError(page: Page, text: string): Promise<string | null> {
    return page.evaluate((src) => {
      const doc = new DOMParser().parseFromString(src, "application/xml");
      return doc.querySelector("parsererror")?.textContent ?? null;
    }, text);
  }

  async function sitemapUrls(request: APIRequestContext): Promise<string[]> {
    const res = await request.get("/sitemap.xml");
    expect(res.status()).toBe(200);
    return [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  }

  /** Parser CSV mínimo con comillas (RFC 4180). */
  function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (ch !== "\r") cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  test("sitemap.xml es XML válido, trae productos y deja fuera lo privado", async ({ page, request }) => {
    const res = await request.get("/sitemap.xml");
    expect(res.headers()["content-type"]).toContain("xml");
    const body = await res.text();
    expect(await xmlError(page, body)).toBeNull();
    const urls = await sitemapUrls(request);
    const paths = urls.map((u) => new URL(u).pathname + new URL(u).search);
    expect(paths).toContain("/");
    expect(paths).toContain("/coleccion");
    expect(paths.some((p) => p.startsWith("/coleccion?c="))).toBe(true);
    expect(paths.filter((p) => p.startsWith("/lentes/")).length).toBeGreaterThan(10);
    for (const p of ["/nosotros", "/envios", "/contacto", "/terminos", "/privacidad", "/lookbook"]) expect(paths).toContain(p);
    expect(paths.filter((p) => /^\/(admin|api|cuenta|checkout|carrito|pedido|login)/.test(p))).toEqual([]);
    expect(body).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}/);
  });

  test("robots.txt bloquea lo privado y apunta al sitemap", async ({ request }) => {
    const res = await request.get("/robots.txt");
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).toMatch(/User-Agent: \*/i);
    expect(text).toMatch(/^Allow: \/$/m);
    for (const d of ["/admin", "/api/", "/cuenta", "/checkout", "/carrito", "/pedido"]) expect(text).toContain(`Disallow: ${d}`);
    expect(text).toMatch(/^Sitemap: https?:\/\/[^\s]+\/sitemap\.xml$/m);
  });

  test("ficha de producto: canonical, título y JSON-LD Product con precio y stock", async ({ page, request }) => {
    const product = (await sitemapUrls(request)).find((u) => new URL(u).pathname.startsWith("/lentes/"));
    expect(product, "el sitemap no trae fichas").toBeTruthy();
    const path = new URL(product!).pathname;
    await page.goto(path);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`${path}$`));
    await expect(page).toHaveTitle(/\| Allister Eyewear$/);
    await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute("content", /^https?:\/\//);

    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    const nodes = blocks.flatMap((b) => { const d: unknown = JSON.parse(b); return Array.isArray(d) ? d : [d]; }) as Record<string, unknown>[];
    const ld = nodes.find((n) => n["@type"] === "Product");
    expect(ld, "falta Product").toBeTruthy();
    const offer = ld!.offers as Record<string, unknown>;
    expect(offer.priceCurrency).toBe("CLP");
    expect(typeof offer.price).toBe("number");
    expect(offer.price as number).toBeGreaterThan(0);
    expect(offer.availability).toMatch(/^https:\/\/schema\.org\/(InStock|OutOfStock)$/);
    expect(offer.itemCondition).toBe("https://schema.org/NewCondition");
    expect(offer.priceValidUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((offer.hasMerchantReturnPolicy as Record<string, unknown>).merchantReturnDays).toBe(10);
    expect((offer.shippingDetails as Record<string, unknown>)["@type"]).toBe("OfferShippingDetails");
    expect((ld!.brand as Record<string, unknown>).name).toBe("Allister Eyewear");
    expect(nodes.some((n) => n["@type"] === "BreadcrumbList")).toBe(true);
  });

  test("portada con Organization, WebSite y FAQPage; colección con canonical limpio", async ({ page }) => {
    await page.goto("/");
    const types = (await page.locator('script[type="application/ld+json"]').allTextContents())
      .flatMap((b) => { const d: unknown = JSON.parse(b); return Array.isArray(d) ? d : [d]; })
      .map((n) => (n as Record<string, unknown>)["@type"]);
    expect(types).toEqual(expect.arrayContaining(["Organization", "WebSite", "FAQPage"]));

    await page.goto("/coleccion?c=luxe&orden=precio-asc&p=2");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/coleccion\?c=luxe$/);
  });

  test("checkout, carrito y búsqueda no se indexan", async ({ page }) => {
    for (const path of ["/checkout", "/carrito", "/pedido"]) {
      await page.goto(path);
      await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute("content", /noindex/);
    }
    await page.goto("/coleccion?q=sol");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("feed de Google Merchant: RSS 2.0 válido con los campos obligatorios", async ({ page, request }) => {
    const res = await request.get("/feeds/google.xml", { timeout: 150_000 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("xml");
    const body = await res.text();
    expect(await xmlError(page, body)).toBeNull();
    expect(body).toContain('xmlns:g="http://base.google.com/ns/1.0"');
    const items = body.split("<item>").slice(1);
    expect(items.length).toBeGreaterThan(10);
    for (const it of items) {
      for (const tag of ["<g:id>", "<title>", "<description>", "<link>", "<g:image_link>", "<g:price>", "<g:availability>", "<g:condition>new", "<g:brand>", "<g:google_product_category>", "<g:shipping>"]) {
        expect(it, tag).toContain(tag);
      }
      expect(it).toMatch(/<g:price>\d+ CLP<\/g:price>/);
      expect(it).not.toMatch(/\/admin/);
    }
    const sitemap = new Set((await sitemapUrls(request)).map((u) => new URL(u).pathname));
    const links = items.map((it) => new URL(it.match(/<link>([^<]+)<\/link>/)![1]).pathname);
    expect(links.filter((l) => !sitemap.has(l)), "productos del feed que no son visibles").toEqual([]);
  });

  test("feed de Meta: CSV con columnas esperadas y solo productos visibles", async ({ request }) => {
    const res = await request.get("/feeds/meta.csv", { timeout: 150_000 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/csv");
    const [header, ...rows] = parseCsv(await res.text());
    for (const col of ["id", "title", "description", "availability", "condition", "price", "sale_price", "link", "image_link", "brand", "google_product_category", "product_type", "item_group_id"]) {
      expect(header).toContain(col);
    }
    expect(rows.length).toBeGreaterThan(10);
    const col = (r: string[], name: string) => r[header.indexOf(name)];
    const ids = new Set<string>();
    const sitemap = new Set((await sitemapUrls(request)).map((u) => new URL(u).pathname));
    for (const r of rows) {
      expect(r.length).toBe(header.length);
      expect(ids.has(col(r, "id")), `id repetido ${col(r, "id")}`).toBe(false);
      ids.add(col(r, "id"));
      expect(col(r, "price")).toMatch(/^\d+ CLP$/);
      expect(["in stock", "out of stock"]).toContain(col(r, "availability"));
      expect(col(r, "image_link")).toMatch(/^https:\/\//);
      expect(sitemap.has(new URL(col(r, "link")).pathname), col(r, "link")).toBe(true);
    }
  });
});
