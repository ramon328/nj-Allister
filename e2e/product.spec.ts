import { test, expect, cartButton, cartDrawer, gotoApp, productWithGalleryAndColors } from "./helpers";

test.describe("Ficha de producto", () => {
  let slug: string;
  test.beforeAll(async ({ request }) => {
    slug = await productWithGalleryAndColors(request);
  });

  test("la galería cambia la foto principal al elegir una miniatura", async ({ page }) => {
    await gotoApp(page, `/lentes/${slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const thumbs = page.getByRole("tablist", { name: "Fotos" }).getByRole("tab");
    await expect(thumbs.first()).toHaveAttribute("aria-selected", "true");
    await thumbs.nth(1).click();
    await expect(thumbs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(thumbs.first()).toHaveAttribute("aria-selected", "false");
    await expect(page.locator(".gallery__main img")).toHaveAttribute("alt", /vista 2$/);
  });

  test("los otros colores llevan a la ficha de esa variante", async ({ page }) => {
    await gotoApp(page, `/lentes/${slug}`);
    const swatch = page.getByRole("link", { name: /^Color / }).first();
    const href = (await swatch.getAttribute("href")) ?? "";
    expect(href).toMatch(/^\/lentes\//);
    await swatch.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("agregar al carro abre el panel con el producto", async ({ page }) => {
    // Cada prueba parte con un contexto nuevo: carro vacío.
    await gotoApp(page, `/lentes/${slug}`);
    const name = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
    await page.getByRole("button", { name: "Agregar al carro" }).click();
    const drawer = cartDrawer(page);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("link", { name })).toBeVisible();
    await expect(cartButton(page)).toHaveAccessibleName("Carro de compras, 1 productos");
  });

  test("el corazón sin sesión lleva a /cuenta?next= con la ficha", async ({ page }) => {
    await gotoApp(page, `/lentes/${slug}`);
    await page.locator(".product__info").getByRole("button", { name: "Agregar a Me gusta" }).click();
    await expect(page).toHaveURL((u) => u.pathname === "/cuenta" && u.searchParams.get("next") === `/lentes/${slug}`);
    await expect(page.getByRole("heading", { name: "Mi cuenta" })).toBeVisible();
  });
});
