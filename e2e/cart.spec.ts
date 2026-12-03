import { test, expect, addToCartFromProduct, cartButton, cartDrawer, cheapestInStock, gotoApp, openCart, parseCLP, type CardInfo } from "./helpers";
import type { Page } from "@playwright/test";

/** Lee un valor de la lista de totales (<dl class="totals">) por su etiqueta. */
async function total(scope: ReturnType<Page["locator"]>, label: RegExp): Promise<string> {
  const row = scope.locator(".totals > div").filter({ has: scope.page().locator("dt", { hasText: label }) });
  return ((await row.locator("dd").textContent()) ?? "").trim();
}

test.describe("Carrito", () => {
  let product: CardInfo;
  test.beforeAll(async ({ request }) => {
    product = await cheapestInStock(request);
  });

  test("el panel del carro abre y cierra con el botón, la X y Esc", async ({ page }) => {
    await addToCartFromProduct(page, product.slug);
    const drawer = cartDrawer(page);
    await drawer.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(drawer).toBeHidden();
    await openCart(page);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    // El fondo solo queda a la vista cuando el panel (440 px) no ocupa toda la pantalla.
    if ((page.viewportSize()?.width ?? 0) > 500) {
      await openCart(page);
      await page.getByRole("button", { name: "Cerrar carro" }).click({ position: { x: 5, y: 5 } });
      await expect(drawer).toBeHidden();
    }
  });

  test("los botones + y − cambian la cantidad y el precio de la línea", async ({ page }) => {
    await addToCartFromProduct(page, product.slug);
    const drawer = cartDrawer(page);
    const qty = drawer.getByRole("group", { name: "Cantidad" });
    await expect(qty.getByRole("button", { name: "Menos" })).toBeDisabled();
    await qty.getByRole("button", { name: "Más" }).click();
    await expect(qty.locator("span")).toHaveText("2");
    await expect(drawer.locator(".line__price")).toHaveText(new RegExp(`^\\$${(product.price * 2).toLocaleString("es-CL").replace(/\./g, "\\.")}$`));
    await expect(cartButton(page)).toHaveAccessibleName("Carro de compras, 2 productos");
    await qty.getByRole("button", { name: "Menos" }).click();
    await expect(qty.locator("span")).toHaveText("1");
    expect(parseCLP(await total(drawer, /Subtotal/))).toBe(product.price);
  });

  test("quitar el producto deja el carro vacío", async ({ page }) => {
    await addToCartFromProduct(page, product.slug);
    const drawer = cartDrawer(page);
    await drawer.getByRole("button", { name: /^Quitar / }).click();
    await expect(drawer.getByText("Tu carro está vacío.")).toBeVisible();
    await expect(cartButton(page)).toHaveAccessibleName("Carro de compras, 0 productos");
  });

  test("el carro se mantiene después de recargar la página", async ({ page }) => {
    await addToCartFromProduct(page, product.slug);
    await page.reload();
    await expect(cartButton(page)).toHaveAccessibleName("Carro de compras, 1 productos");
    await gotoApp(page, "/carrito");
    await expect(page.locator(".cartpage .line__name", { hasText: product.name })).toBeVisible();
  });

  test("/carrito suma bien y avisa cuánto falta para el envío gratis", async ({ page }) => {
    await addToCartFromProduct(page, product.slug);
    // La tienda puede tener envío gratis desde un mínimo o "a todo Chile" (mínimo 0).
    const perks = page.locator(".product__perks");
    const freeEverywhere = (await perks.getByText(/Envío gratis a todo Chile/).count()) > 0;
    const freeMin = freeEverywhere ? 0 : parseCLP((await perks.getByText(/Envío gratis desde/).textContent()) ?? "");
    if (!freeEverywhere) expect(freeMin).toBeGreaterThan(0);

    await gotoApp(page, "/carrito");
    const aside = page.locator(".cartpage__aside");
    const subtotal = parseCLP(await total(aside, /Subtotal/));
    expect(subtotal).toBe(product.price);
    if (freeEverywhere) {
      // Sin mínimo: despacho gratis desde la primera unidad y sin aviso de "te faltan".
      await expect.poll(() => total(aside, /Despacho/)).toBe("Gratis");
      await expect(aside.getByText(/para el envío gratis/)).toHaveCount(0);
      return;
    }
    if (subtotal < freeMin) {
      const ship = parseCLP(await total(aside, /Despacho/));
      expect(ship).toBeGreaterThan(0);
      expect(parseCLP(await total(aside, /Total/))).toBe(subtotal + ship);
      await expect(aside.getByText(/Te faltan .* para el envío gratis\./)).toContainText((freeMin - subtotal).toLocaleString("es-CL"));
    }

    // Subir unidades hasta pasar el mínimo: despacho gratis y sin aviso. Con una promoción
    // automática vigente (p. ej. 2x1) el mínimo se mide sobre el subtotal ya rebajado, así que
    // se suben el doble de unidades y se lee el descuento de la fila "… aplicado".
    const needed = Math.min(20, Math.ceil(freeMin / product.price) * 2);
    const plus = page.getByRole("button", { name: "Agregar una unidad" });
    for (let n = 1; n < needed; n++) await plus.click();
    await expect(page.getByRole("group", { name: /^Cantidad de / }).locator("span")).toHaveText(String(needed));
    expect(parseCLP(await total(aside, /Subtotal/))).toBe(product.price * needed);
    const promoRow = aside.locator(".totals__promo dd");
    const promo = (await promoRow.count()) ? parseCLP((await promoRow.textContent()) ?? "") : 0;
    if (product.price * needed - promo >= freeMin) {
      await expect.poll(() => total(aside, /Despacho/)).toBe("Gratis");
      await expect(aside.getByText(/para el envío gratis/)).toHaveCount(0);
      expect(parseCLP(await total(aside, /Total/))).toBe(product.price * needed - promo);
    }
  });
});
