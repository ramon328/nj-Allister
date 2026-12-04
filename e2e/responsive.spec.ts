import type { Page } from "@playwright/test";
import { test, expect, addToCartFromProduct, cheapestInStock, expectNoHorizontalOverflow, gotoApp, AUTH } from "./helpers";

/** Sin scroll horizontal en las páginas clave, de 320 a 1440 px. */
const WIDTHS = [320, 390, 768, 1024, 1440];
/** Carga la página una vez y la revisa en cada ancho (el layout es CSS: basta redimensionar). */
async function checkWidths(page: Page, url: string, open: (p: Page, u: string) => Promise<unknown> = gotoApp) {
  await page.setViewportSize({ width: WIDTHS[0], height: 900 });
  await open(page, url);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await test.step(`${url} · ${width} px`, () => expectNoHorizontalOverflow(page));
  }
}

const PAGES = ["/", "/coleccion", "/coleccion?q=zzqxwvjk", "/carrito", "/checkout", "/cuenta", "/pedido", "/nosotros", "/contacto", "/lookbook", "/envios", "/terminos", "/privacidad"];

test.describe("Responsive: sin desborde horizontal", () => {
  // El ancho se fija a mano: con una pasada (escritorio) basta.
  test.skip(({ isMobile }) => isMobile, "Recorre todos los anchos desde el proyecto de escritorio.");

  for (const url of PAGES) {
    test(`${url} en ${WIDTHS.join(", ")} px`, async ({ page }) => {
      await checkWidths(page, url);
    });
  }

  test("ficha de producto, carro y checkout con productos", async ({ page, request }) => {
    const product = await cheapestInStock(request);
    await addToCartFromProduct(page, product.slug);
    for (const url of [`/lentes/${product.slug}`, "/carrito", "/checkout"]) {
      await checkWidths(page, url);
    }
  });

  test.describe("con sesión", () => {
    test.use({ storageState: AUTH.customer });
    test("páginas de la cuenta", async ({ page }) => {
      for (const url of ["/cuenta", "/cuenta/compras", "/cuenta/me-gusta"]) {
        await checkWidths(page, url);
      }
    });
  });

  test.describe("panel de administración", () => {
    test.use({ storageState: AUTH.admin });
    test("rutas del panel", async ({ page }) => {
      for (const url of ["/admin", "/admin/pedidos", "/admin/productos", "/admin/correo"]) {
        await checkWidths(page, url, async (p, u) => {
          await p.goto(u);
          await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
        });
      }
    });
  });
});
