import type { Browser, Locator, Page } from "@playwright/test";
import {
  test, expect, ORDERS_ENABLED, addToCartFromProduct, cancelOrder, cartDrawer, catalogCards, customer, fillCheckout, gotoApp, orderFromUrl, parseCLP, submitCheckout,
  type CardInfo, type CreatedOrder,
} from "./helpers";

/**
 * Promoción automática vigente (2x1 de la tienda): carro, /carrito y checkout muestran la línea
 * "2x1 aplicado" y la etiqueta "Gratis" en la unidad más barata; con 1 producto se ve el aviso.
 * Si no hay ninguna promoción vigente (p. ej. venció), las pruebas se saltan.
 */
async function row(scope: Locator, label: RegExp): Promise<number> {
  const r = scope.locator(".totals > div").filter({ has: scope.page().locator("dt", { hasText: label }) });
  return parseCLP(((await r.locator("dd").textContent()) ?? "").trim());
}
const shippingOf = async (scope: Locator) => {
  const r = scope.locator(".totals > div").filter({ has: scope.page().locator("dt", { hasText: /Despacho/ }) });
  const t = ((await r.locator("dd").textContent()) ?? "").trim();
  return t === "Gratis" ? 0 : parseCLP(t);
};

/** Precio unitario de cada línea del panel (cantidad 1). */
async function linePrices(page: Page): Promise<number[]> {
  return (await cartDrawer(page).locator(".line__price").allTextContents()).map(parseCLP);
}

test.describe("Promociones automáticas (2x1)", () => {
  let products: CardInfo[] = [];
  let live = false;
  test.beforeAll(async ({ request }) => {
    const cards = (await catalogCards(request, "?orden=precio-asc")).filter((c) => !c.soldOut);
    // Dos productos de precio distinto (para saber cuál sale gratis).
    const first = cards[0];
    const second = cards.find((c) => c.price !== first?.price);
    products = first && second ? [first, second] : [];
    if (first) live = /class="promo-badge"/.test(await (await request.get(`/lentes/${first.slug}`)).text());
  });
  test.beforeEach(() => {
    test.skip(products.length < 2, "Faltan dos productos con stock y precios distintos.");
    test.skip(!live, "No hay una promoción automática vigente.");
  });

  test("la ficha muestra el badge; con 1 par el carro invita a sumar otro", async ({ page }) => {
    await addToCartFromProduct(page, products[0].slug);
    await expect(page.locator(".promo-badge")).toContainText(/el de menor precio sale gratis/);
    const drawer = cartDrawer(page);
    await expect(drawer.locator(".promo-nudge")).toContainText(/Agrega otro par y llévatelo gratis/);
    await expect(drawer.locator(".totals__promo")).toHaveCount(0);
  });

  test("con 2 productos: '2x1 aplicado', 'Gratis' en el más barato y totales iguales en carro, /carrito y checkout", async ({ page }) => {
    await addToCartFromProduct(page, products[0].slug);
    await addToCartFromProduct(page, products[1].slug);
    const drawer = cartDrawer(page);
    const prices = await linePrices(page);
    expect(prices).toHaveLength(2);
    const cheapest = Math.min(...prices);
    const subtotal = prices[0] + prices[1];

    await expect(drawer.locator(".totals__promo dt")).toHaveText(/aplicado$/);
    expect(await row(drawer, /aplicado/)).toBe(cheapest);
    await expect(drawer.locator(".free-tag")).toHaveCount(1);
    await expect(drawer.locator(".line").filter({ has: page.locator(".free-tag") }).locator(".line__price")).toHaveText(new RegExp(cheapest.toLocaleString("es-CL").replace(/\./g, "\\.")));
    await expect(drawer.locator(".promo-nudge")).toHaveCount(0);
    const drawerTotal = await row(drawer, /^Total/);
    expect(drawerTotal).toBe(subtotal - cheapest + (await shippingOf(drawer)));

    await gotoApp(page, "/carrito");
    const aside = page.locator(".cartpage__aside");
    expect(await row(aside, /aplicado/)).toBe(cheapest);
    await expect(page.locator(".cartpage .free-tag")).toHaveCount(1);
    expect(await row(aside, /^Total/)).toBe(drawerTotal);

    await gotoApp(page, "/checkout");
    const sum = page.locator(".checkout__aside");
    expect(await row(sum, /aplicado/)).toBe(cheapest);
    await expect(sum.locator(".free-tag")).toHaveCount(1);
    expect(await row(sum, /^Total/)).toBe(drawerTotal);
    await page.screenshot({ path: "test-results/promo-checkout-2x1.png", fullPage: false });
  });

  test("un código que descuenta menos que el 2x1 no se acumula y se explica", async ({ page }) => {
    await addToCartFromProduct(page, products[0].slug);
    await addToCartFromProduct(page, products[1].slug);
    await gotoApp(page, "/checkout");
    await expect(page.locator("#promo-msg")).toContainText(/no se acumulan con el 2x1/);
  });
});

/* Compra real con el 2x1: SOLO con E2E_ALLOW_ORDERS=1 y en escritorio. El pedido se cancela siempre. */
test.describe("Promociones — compra real (E2E_ALLOW_ORDERS)", () => {
  test.skip(!ORDERS_ENABLED, "Define E2E_ALLOW_ORDERS=1 para crear pedidos de prueba.");
  test.skip(({ isMobile }) => isMobile, "Los pedidos reales se prueban solo en escritorio.");
  const created: CreatedOrder[] = [];
  let products: CardInfo[] = [];
  test.beforeAll(async ({ request }) => {
    const cards = (await catalogCards(request, "?orden=precio-asc")).filter((c) => !c.soldOut);
    const second = cards.find((c) => c.price !== cards[0]?.price);
    products = cards[0] && second ? [cards[0], second] : [];
  });
  test.afterAll(async ({ browser, baseURL }: { browser: Browser; baseURL: string | undefined }) => {
    const ctx = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    try {
      for (const o of created) await cancelOrder(page, o);
    } finally {
      await ctx.close();
    }
  });

  test("el pedido guarda el 2x1 y el total coincide con el checkout", async ({ page }) => {
    test.skip(products.length < 2, "Faltan dos productos con stock.");
    await addToCartFromProduct(page, products[0].slug);
    await addToCartFromProduct(page, products[1].slug);
    await gotoApp(page, "/checkout");
    const sum = page.locator(".checkout__aside");
    test.skip((await sum.locator(".totals__promo").count()) === 0, "No hay una promoción automática vigente.");
    const expectedTotal = await row(sum, /^Total/);
    const expectedPromo = await row(sum, /aplicado/);
    await fillCheckout(page, { name: "QA E2E", email: customer().email, phone: "+56 9 1234 5678", street: "Avenida Apoquindo", number: "4501", comuna: "Las Condes", city: "Santiago", postal: "7640000", notes: "Pedido automático de prueba E2E (2x1): no despachar." });
    await submitCheckout(page);
    await page.waitForURL(/\/pedido\/[0-9a-f-]{36}\?k=[a-f0-9]{48}&nuevo=1/, { timeout: 30_000 });
    created.push(orderFromUrl(page.url()));
    const totals = page.locator(".order__items");
    await expect(totals.locator(".totals__off dt")).toHaveText(/2x1 aplicado|aplicado/);
    expect(await row(totals, /aplicado/)).toBe(expectedPromo);
    expect(await row(totals, /^Total/)).toBe(expectedTotal);
    await expect(page.locator(".order__items .free-tag")).toHaveCount(1);
    await expect(page.getByRole("button", { name: new RegExp(`^Acepto el total de .*${expectedTotal.toLocaleString("es-CL").replace(/\./g, "\\.")}.* y pagar( con Webpay)?$`) })).toBeVisible();
  });
});
