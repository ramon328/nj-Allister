import { test, expect, gotoApp, isMobile } from "./helpers";

test.describe("Portada y navegación", () => {
  test("la portada muestra hero, colecciones y productos", async ({ page }) => {
    const res = await gotoApp(page, "/");
    expect(res?.status()).toBe(200);
    // El título del hero viene del CMS (carrusel o foto única): basta con que haya un h1 visible en el hero.
    const h1 = page.locator("section#hero").getByRole("heading", { level: 1 });
    await expect(h1).toBeVisible();
    await expect(h1).not.toHaveText("");

    const colecciones = page.getByRole("region", { name: /Encuentra tus anteojos/ });
    await expect(colecciones).toBeVisible();
    expect(await colecciones.locator('a[href^="/coleccion?c="]').count()).toBeGreaterThanOrEqual(3);

    const destacados = page.locator("#destacados");
    await expect(destacados.locator(".pcard").first()).toBeVisible();
    expect(await destacados.locator(".pcard").count()).toBeGreaterThan(0);
  });

  // [enlace del header de escritorio, enlace del menú móvil (lleva "01", "02"... delante), destino]
  const NAV: Array<[string, RegExp, RegExp]> = [
    ["LUXE", /LUXE$/, /c=luxe/],
    ["Generación-A", /Generación-A$/, /c=generacion-a/],
    ["Filtro Azul", /Filtro Azul$/, /c=filtro-azul/],
    ["Lectura", /Lectura Magnéticos$/, /c=lectura/],
    ["Ofertas", /Ofertas$/, /c=oferta/],
  ];

  test("los enlaces del menú principal llevan a cada colección", async ({ page }) => {
    for (const [label, mobileLabel, url] of NAV) {
      await gotoApp(page, "/");
      if (isMobile(page)) {
        await page.getByRole("button", { name: "Abrir menú" }).click();
        await page.getByRole("navigation", { name: "Menú móvil" }).getByRole("link", { name: mobileLabel }).click();
      } else {
        await page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: label, exact: true }).click();
      }
      await expect(page).toHaveURL(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator(".pcard").first()).toBeVisible();
    }
  });

  test("el logo vuelve a la portada", async ({ page }) => {
    await gotoApp(page, "/coleccion");
    await page.getByRole("link", { name: "Allister Eyewear, inicio" }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("todos los enlaces internos del pie de página responden 200", async ({ page }) => {
    await gotoApp(page, "/");
    const hrefs = await page.getByRole("contentinfo").locator("a[href^='/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href") ?? ""))]);
    expect(hrefs.length).toBeGreaterThan(5);
    for (const href of hrefs) {
      const res = await page.request.get(href);
      expect(res.status(), `pie de página: ${href}`).toBe(200);
    }
  });

  test("una ruta inexistente muestra la página 404", async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/status of 404/);
    const res = await page.goto("/esta-pagina-no-existe-e2e");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: /Esta página\s*no existe/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ver la colección" })).toHaveAttribute("href", "/coleccion");
  });

  test("una ficha de producto inexistente responde 404", async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/status of 404/);
    const res = await page.goto("/lentes/producto-que-no-existe-e2e");
    expect(res?.status()).toBe(404);
  });
});
