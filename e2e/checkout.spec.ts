import type { Browser } from "@playwright/test";
import {
  test, expect, AUTH, ORDERS_ENABLED, addToCartFromProduct, cancelOrder, cartButton, cheapestInStock, customer, fillCheckout, gotoApp, orderFromUrl, submitCheckout,
  type CardInfo, type CheckoutData, type CreatedOrder,
} from "./helpers";

/** Direcciones reales que deben pasar sin errores (comuna, código postal, región que se fija sola). */
type Combo = CheckoutData & { label: string; region: string; canonical: string };
const BASE = { email: "qa.e2e@example.com", street: "Avenida Apoquindo", number: "4501" };
const COMBOS: Combo[] = [
  { ...BASE, label: "Las Condes 7640000, depto y teléfono +56 9", name: "José Ñúñez Peña", phone: "+56 9 1234 5678", apartment: "Depto 1203", comuna: "Las Condes", city: "Santiago", postal: "7640000", region: "Metropolitana de Santiago", canonical: "Las Condes" },
  { ...BASE, label: "Providencia 7510000, sin depto, teléfono 912345678", name: "Ana Pérez", phone: "912345678", comuna: "Providencia", city: "Santiago", postal: "7510000", region: "Metropolitana de Santiago", canonical: "Providencia" },
  { ...BASE, label: "Santiago 8320000, teléfono 56912345678", name: "Luis Muñoz", phone: "56912345678", comuna: "Santiago", city: "Santiago", postal: "8320000", region: "Metropolitana de Santiago", canonical: "Santiago" },
  { ...BASE, label: "viña del mar en minúsculas y sin tilde, 2520000", name: "Camila Rojas", phone: "+56 9 8765 4321", apartment: "Casa 2", comuna: "viña del mar", city: "Viña del Mar", postal: "2520000", region: "Valparaíso", canonical: "Viña del Mar" },
  { ...BASE, label: "CONCEPCION en mayúsculas sin tilde, 4030000", name: "Pedro González", phone: "+56912345678", comuna: "CONCEPCION", city: "Concepción", postal: "4030000", region: "Biobío", canonical: "Concepción" },
  { ...BASE, label: "Puerto Montt 5480000, teléfono con paréntesis", name: "Sofía Ñancupil", phone: "+56 (9) 8765-4321", comuna: "Puerto Montt", city: "Puerto Montt", postal: "5480000", region: "Los Lagos", canonical: "Puerto Montt" },
  { ...BASE, label: "Ñuñoa con código postal vacío y nombre largo", name: "María José de los Ángeles Fernández Muñoz-Peñaloza", phone: "+56 2 2345 6789", comuna: "Ñuñoa", city: "Santiago", postal: "", region: "Metropolitana de Santiago", canonical: "Ñuñoa" },
];

test.describe("Checkout — validación (sin crear pedidos)", () => {
  let product: CardInfo;
  test.beforeAll(async ({ request }) => {
    product = await cheapestInStock(request);
  });
  test.beforeEach(async ({ page }) => {
    await addToCartFromProduct(page, product.slug);
    await gotoApp(page, "/checkout");
    await expect(page.locator("form.checkout")).toBeVisible();
  });

  test("enviar vacío marca los campos con error y enfoca el primero", async ({ page }) => {
    await submitCheckout(page);
    await expect(page.getByRole("alert").filter({ hasText: "Revisa los campos marcados." })).toBeVisible();
    const name = page.getByLabel("Nombre y apellido");
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(name).toBeFocused();
    for (const label of ["Teléfono", "Correo", "Calle", "Comuna", "Ciudad"]) {
      await expect(page.locator("form.checkout").getByLabel(label, { exact: true })).toHaveAttribute("aria-invalid", "true");
    }
    await expect(page.getByText("Para continuar, acepta los términos y la política de privacidad.")).toBeVisible();
    await expect(page).toHaveURL(/\/checkout$/);
  });

  test("un código de descuento inválido muestra el aviso y no descuenta", async ({ page }) => {
    const promo = page.getByLabel("Código de descuento");
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page.locator("#promo-msg")).toHaveText("Escribe un código para aplicarlo.");
    await promo.fill("NOEXISTE99");
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page.locator("#promo-msg")).toHaveText(/Ese código no es válido o ya venció/);
    await expect(page.locator(".totals__off")).toHaveCount(0);
  });

  for (const combo of COMBOS) {
    test(`dirección válida sin errores falsos: ${combo.label}`, async ({ page }) => {
      await fillCheckout(page, combo);
      const form = page.locator("form.checkout");
      // Al reconocer la comuna se fija la región sola.
      await expect(form.getByLabel("Región")).toHaveValue(combo.region);
      if (combo.postal === "") await expect(form.getByLabel("Código postal")).toHaveValue("");
      // Sin errores en el cliente antes de enviar.
      await expect(form.locator(".field-msg--error")).toHaveCount(0);

      // Validación real del servidor sin crear el pedido: se envía con el carro vacío ("items": [])
      // para que la única falla posible sea el carro; cualquier error de campo sería un falso positivo.
      await form.locator('input[name="items"]').evaluate((el: HTMLInputElement) => { el.value = "[]"; });
      await submitCheckout(page);
      // Solo falla el carro: el mensaje lo dice explícitamente y no marca campos.
      await expect(page.getByRole("alert").filter({ hasText: "Hay un problema con tu carro" })).toBeVisible();
      await expect(form.locator('[aria-invalid="true"]')).toHaveCount(0);
      await expect(form.locator(".field-msg--error")).toHaveCount(0);
    });
  }

  test("escribir la comuna letra por letra fija la región y propone el código postal, que se puede reemplazar", async ({ page }) => {
    const form = page.locator("form.checkout");
    await form.getByLabel("Región").selectOption("Los Lagos");
    await form.getByLabel("Comuna").pressSequentially("las condes", { delay: 20 });
    await expect(form.getByLabel("Región")).toHaveValue("Metropolitana de Santiago");
    await expect(form.getByLabel("Código postal")).toHaveValue(/^\d{7}$/);
    await form.getByLabel("Código postal").fill("7640000");
    await expect(form.getByLabel("Código postal")).toHaveValue("7640000");
    await expect(form.locator(".field-msg--error")).toHaveCount(0);
  });

  test("un código postal de 6 dígitos y una comuna inventada sí marcan error", async ({ page }) => {
    await fillCheckout(page, { ...COMBOS[0], comuna: "Comuna Inventada", postal: "764000" });
    await submitCheckout(page);
    await expect(page.getByLabel("Comuna")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(/Comuna no reconocida/)).toBeVisible();
  });
});

/* -------------------------------------------------------------------------
   Compra real: SOLO con E2E_ALLOW_ORDERS=1 y solo en escritorio (el checkout tiene
   un límite de 6 pedidos por hora por IP). Cada pedido creado se cancela siempre.
   ----------------------------------------------------------------------- */
test.describe("Checkout — compra real (E2E_ALLOW_ORDERS)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!ORDERS_ENABLED, "Define E2E_ALLOW_ORDERS=1 para crear pedidos de prueba.");
  test.skip(({ isMobile }) => isMobile, "Los pedidos reales se prueban solo en escritorio.");

  const created: Array<CreatedOrder & { cancelled?: boolean }> = [];
  let product: CardInfo;
  test.beforeAll(async ({ request }) => {
    product = await cheapestInStock(request);
  });

  async function cancelAll(browser: Browser, baseURL: string | undefined) {
    const ctx = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    try {
      for (const o of created.filter((x) => !x.cancelled)) {
        await cancelOrder(page, o);
        o.cancelled = true;
      }
    } finally {
      await ctx.close();
    }
  }
  test.afterAll(async ({ browser, baseURL }) => {
    await cancelAll(browser, baseURL);
  });

  test("compra como invitado: crea el pedido, redirige a Flow y se cancela", async ({ page, browser, baseURL }) => {
    const qa = customer();
    await addToCartFromProduct(page, product.slug);
    await gotoApp(page, "/checkout");
    await fillCheckout(page, { ...COMBOS[0], name: "QA E2E", email: qa.email, notes: "Pedido automático de prueba E2E: no despachar." });
    await submitCheckout(page);
    await page.waitForURL(/\/pedido\/[0-9a-f-]{36}\?k=[a-f0-9]{48}&nuevo=1/, { timeout: 30_000 });
    const order = orderFromUrl(page.url());
    created.push(order);

    await expect(page.getByText(/Recibimos tu pedido y reservamos tus anteojos/)).toBeVisible();
    await expect(page.locator(".order__head .tag")).toHaveText("Pendiente de pago");
    await expect(page.locator(".order__addr")).toContainText("Las Condes");
    await expect(page.locator(".order__addr")).toContainText("7640000");
    await expect(page.locator(".order__addr")).toContainText("Depto 1203");
    await expect(cartButton(page)).toHaveAccessibleName("Carro de compras, 0 productos");
    order.number = Number(((await page.getByRole("heading", { level: 1 }).textContent()) ?? "").replace(/\D/g, ""));

    await test.step("pagar lleva a la pasarela de Flow (sin pagar)", async () => {
      await page.getByRole("button", { name: /^Acepto el total de .* y pagar( con Webpay)?$/ }).click();
      await page.waitForURL(/flow\.cl/, { waitUntil: "commit", timeout: 30_000 });
      expect(new URL(page.url()).hostname).toMatch(/(^|\.)flow\.cl$/);
    });

    await test.step("con Mercado Pago conectado, su botón lleva a Mercado Pago (sin pagar)", async () => {
      await page.goto(`/pedido/${order.id}?k=${order.token}`);
      const mp = page.getByRole("button", { name: /^Acepto el total de .* y pagar con Mercado Pago$/ });
      if ((await mp.count()) === 0) return; // Mercado Pago no configurado en este entorno
      await mp.click();
      await page.waitForURL(/mercadopago\.c|mercadolibre\.c|mercadopago\.com/, { waitUntil: "commit", timeout: 30_000 });
      expect(new URL(page.url()).hostname).toMatch(/mercadopago|mercadolibre/);
    });

    await test.step("seguimiento por número y correo abre el pedido", async () => {
      await gotoApp(page, "/pedido");
      await page.getByLabel("Número de pedido").fill(String(order.number));
      await page.getByLabel("Correo de la compra").fill(qa.email);
      await page.getByRole("button", { name: "Ver mi pedido" }).click();
      await page.waitForURL(new RegExp(`/pedido/${order.id}\\?k=`));
      await expect(page.getByRole("heading", { level: 1 })).toContainText(`#${order.number}`);
    });

    await test.step("cancelar el pedido lo deja Cancelado", async () => {
      await cancelAll(browser, baseURL);
      await page.goto(`/pedido/${order.id}?k=${order.token}`);
      await expect(page.locator(".order__head .tag")).toHaveText("Cancelado");
      await expect(page.getByRole("button", { name: /y pagar/ })).toHaveCount(0);
    });
  });

  test.describe("con sesión de cliente", () => {
    test.use({ storageState: AUTH.customer });

    test("compra con cuenta en regiones (Viña del Mar): queda en Mis compras y se cancela", async ({ page, browser, baseURL }) => {
      const qa = customer();
      await addToCartFromProduct(page, product.slug);
      await gotoApp(page, "/checkout");
      await expect(page.getByText(`Comprando como ${qa.email}`)).toBeVisible();
      await expect(page.getByLabel("Correo")).toHaveValue(qa.email);
      await fillCheckout(page, { ...COMBOS[3], name: "QA E2E", email: qa.email });
      await submitCheckout(page);
      await page.waitForURL(/\/pedido\/[0-9a-f-]{36}\?k=/, { timeout: 30_000 });
      const order = orderFromUrl(page.url());
      created.push(order);
      // La comuna se guarda con el nombre oficial y la región correcta.
      await expect(page.locator(".order__addr")).toContainText("Viña del Mar, Valparaíso");

      await gotoApp(page, "/cuenta/compras");
      await expect(page.locator(`a[href="/pedido/${order.id}"]`)).toBeVisible();

      await cancelAll(browser, baseURL);
      await gotoApp(page, "/cuenta/compras");
      await expect(page.locator(`a[href="/pedido/${order.id}"]`)).toContainText("Cancelado");
    });
  });
});
