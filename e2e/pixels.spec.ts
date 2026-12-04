import type { Page } from "@playwright/test";
import { test, expect, gotoApp, cheapestInStock } from "./helpers";

/**
 * Pixeles de Meta / TikTok / GA4 en el sitio.
 * - Por defecto (sin IDs configurados): ningún script de terceros se carga.
 * - Con E2E_TRACKING_IDS=1 el servidor debe haberse iniciado con IDs de PRUEBA en el entorno
 *   (META_PIXEL_ID=111111111111111 TIKTOK_PIXEL_ID=TESTPIXEL0000000000 GA4_MEASUREMENT_ID=G-TEST000000):
 *   se verifica que los scripts se piden y que los eventos quedan en cola.
 * En ambos casos TODO pedido a las plataformas se aborta: la prueba nunca envía eventos reales.
 */
const THIRD_PARTY = /connect\.facebook\.net|facebook\.com\/tr|analytics\.tiktok\.com|googletagmanager\.com|google-analytics\.com/;
const WITH_IDS = process.env.E2E_TRACKING_IDS === "1";

async function blockThirdParty(page: Page): Promise<string[]> {
  const hits: string[] = [];
  await page.route(THIRD_PARTY, (route) => {
    hits.push(route.request().url());
    return route.abort();
  });
  return hits;
}

test.describe("Pixeles de medición", () => {
  test("sin IDs configurados no se carga ningún script de terceros", async ({ page, request, consoleGuard }) => {
    test.skip(WITH_IDS, "El servidor corre con IDs de prueba.");
    consoleGuard.ignore(/./); // solo interesa la red
    const hits = await blockThirdParty(page);
    await gotoApp(page, "/");
    const { slug } = await cheapestInStock(request);
    await gotoApp(page, `/lentes/${slug}`);
    await page.waitForTimeout(1500);
    expect(hits).toEqual([]);
    await expect(page.locator("script#al-pixels")).toHaveCount(0);
  });

  test("con IDs de prueba se cargan los tres pixeles y los eventos quedan en cola", async ({ page, request, consoleGuard }) => {
    test.skip(!WITH_IDS, "Requiere un servidor iniciado con IDs de prueba (E2E_TRACKING_IDS=1).");
    consoleGuard.ignore(/./); // los scripts abortados generan errores de red esperados
    const hits = await blockThirdParty(page);
    const { slug } = await cheapestInStock(request);
    await gotoApp(page, `/lentes/${slug}`);
    await expect(page.locator("script#al-pixels")).toHaveCount(1);
    await expect.poll(() => hits.some((u) => u.includes("connect.facebook.net") && u.includes("fbevents.js"))).toBe(true);
    await expect.poll(() => hits.some((u) => u.includes("analytics.tiktok.com"))).toBe(true);
    await expect.poll(() => hits.some((u) => u.includes("googletagmanager.com/gtag/js?id=G-TEST000000"))).toBe(true);

    // fbevents.js está bloqueado: el stub de Meta guarda en cola init, PageView y ViewContent con el SKU.
    const queued = await page.evaluate(() => {
      const w = window as unknown as { fbq?: { queue?: unknown[][] }; dataLayer?: unknown[] };
      return { fbq: JSON.parse(JSON.stringify(w.fbq?.queue ?? [])) as unknown[][], ga: JSON.parse(JSON.stringify(w.dataLayer ?? [])) as unknown[] };
    });
    const names = queued.fbq.map((args) => `${String(args[0])}:${String(args[1])}`);
    expect(names).toContain("init:111111111111111");
    expect(names).toContain("track:PageView");
    expect(names).toContain("track:ViewContent");
    const view = queued.fbq.find((a) => a[1] === "ViewContent")?.[2] as { currency?: string; content_ids?: string[] } | undefined;
    expect(view?.currency).toBe("CLP");
    expect(view?.content_ids?.length).toBe(1);
    expect(JSON.stringify(queued.ga)).toContain("view_item");

    // AddToCart al agregar al carro.
    await page.getByRole("button", { name: "Agregar al carro" }).first().click();
    await expect.poll(() => page.evaluate(() => JSON.stringify((window as unknown as { fbq?: { queue?: unknown[] } }).fbq?.queue ?? []).includes("AddToCart"))).toBe(true);
  });
});
