import { test, expect, catalogCards, gotoApp, isMobile, parseCLP } from "./helpers";

test.describe("Catálogo", () => {
  test("filtrar por tipo marca el chip y solo muestra ese tipo", async ({ page }) => {
    await gotoApp(page, "/coleccion");
    await page.getByRole("navigation", { name: "Tipo" }).getByRole("link", { name: "Sol", exact: true }).click();
    await expect(page).toHaveURL(/tipo=sol/);
    const chip = page.getByRole("navigation", { name: "Tipo" }).getByRole("link", { name: "Sol", exact: true });
    await expect(chip).toHaveClass(/is-on/);
    const kickers = await page.locator(".pcard__kicker").allTextContents();
    expect(kickers.length).toBeGreaterThan(0);
    for (const k of kickers) expect(k).toMatch(/^Sol/);
  });

  test("filtrar por colección cambia el título y el conteo", async ({ page }) => {
    await gotoApp(page, "/coleccion");
    const nav = page.getByRole("navigation", { name: "Colecciones" });
    const second = nav.getByRole("link").nth(1);
    const href = (await second.getAttribute("href")) ?? "";
    expect(href).toMatch(/c=/);
    await second.click();
    await expect(page).toHaveURL(new RegExp(href.replace(/[?]/g, "\\?")));
    await expect(page.getByText("Colección", { exact: true }).first()).toBeVisible();
    await expect(nav.getByRole("link").nth(1)).toHaveClass(/is-on/);
    const count = parseCLP((await page.locator(".filters__count").textContent()) ?? "0");
    expect(count).toBeGreaterThan(0);
  });

  test("ordenar por menor y mayor precio deja los precios en orden", async ({ page }) => {
    for (const [label, asc] of [["Menor precio", true], ["Mayor precio", false]] as const) {
      await gotoApp(page, "/coleccion");
      await page.getByRole("navigation", { name: "Ordenar" }).getByRole("link", { name: label }).click();
      await expect(page).toHaveURL(asc ? /orden=precio-asc/ : /orden=precio-desc/);
      const prices = (await page.locator(".pcard__price > span").allTextContents()).map(parseCLP);
      expect(prices.length).toBeGreaterThan(1);
      const sorted = [...prices].sort((a, b) => (asc ? a - b : b - a));
      expect(prices).toEqual(sorted);
    }
  });

  test("buscar desde el header lleva a /coleccion?q= con resultados", async ({ page, request }) => {
    const [first] = await catalogCards(request);
    const term = first.name.split(/\s+/).slice(-2).join(" ");
    await gotoApp(page, "/");
    if (isMobile(page)) await page.getByRole("button", { name: "Abrir menú" }).click();
    const box = page.getByRole("searchbox", { name: "Buscar anteojos" });
    await box.fill(term);
    await box.press("Enter");
    await expect(page).toHaveURL(/\/coleccion\?q=/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(term);
    await expect(page.locator(".pcard").first()).toBeVisible();
  });

  test("buscar por URL ?q= filtra el catálogo", async ({ page, request }) => {
    const [first] = await catalogCards(request);
    await gotoApp(page, `/coleccion?q=${encodeURIComponent(first.name)}`);
    await expect(page.locator(".pcard__name", { hasText: first.name }).first()).toBeVisible();
  });

  test("una búsqueda sin resultados muestra el estado vacío con sugerencias", async ({ page }) => {
    await gotoApp(page, "/coleccion?q=zzqxwvjk");
    await expect(page.getByRole("heading", { name: /Nada para “zzqxwvjk”/ })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Colecciones sugeridas" }).getByRole("link").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Ver todo el catálogo" })).toBeVisible();
    await expect(page.locator(".pcard")).toHaveCount(0);
  });

  test("la paginación no repite productos entre la página 1 y la 2", async ({ page, request }) => {
    await gotoApp(page, "/coleccion");
    const pager = page.getByRole("navigation", { name: "Páginas" });
    await expect(pager).toBeVisible();
    await pager.getByRole("link", { name: "2", exact: true }).click();
    await expect(page).toHaveURL(/p=2/);
    await expect(pager.getByRole("link", { name: "2", exact: true })).toHaveAttribute("aria-current", "page");

    const p1 = (await catalogCards(request)).map((c) => c.slug);
    const p2 = (await catalogCards(request, "?p=2")).map((c) => c.slug);
    expect(p1.length).toBe(24);
    expect(p2.length).toBeGreaterThan(0);
    expect(p1.filter((s) => p2.includes(s)), "productos repetidos entre páginas").toEqual([]);
    expect(new Set(p1).size).toBe(p1.length);
  });
});
