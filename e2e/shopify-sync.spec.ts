import { test, expect, AUTH } from "./helpers";

/**
 * Sincronización con Shopify y descripciones con tabla. Base REAL: solo lectura.
 * No se presiona "Sincronizar" (escribiría en producción): solo se verifica acceso y presencia.
 */
const TABLE_PRODUCT = "/lentes/anteojo-de-sol-oliver-ii-black-polarizados-copia";

test.describe("Ficha con tabla (descripción sincronizada de Shopify)", () => {
  test("la guía de tipos de lente se muestra como <table>", async ({ page }) => {
    await page.goto(TABLE_PRODUCT);
    const table = page.locator(".product__desc table");
    await expect(table).toHaveCount(1);
    await table.scrollIntoViewIfNeeded();
    await expect(table.locator("tbody tr")).toHaveCount(4);
    await expect(table.locator("thead th")).toHaveText(["Tipo de lente", "Función principal"]);
    await expect(table.getByRole("rowheader", { name: "Polarizado" })).toBeVisible();
    await expect(table.getByRole("cell", { name: "Ayuda a reducir reflejos del agua o el pavimento." })).toBeVisible();
    // Sin barras de markdown a la vista ni scroll lateral de la página.
    await expect(page.locator(".product__desc")).not.toContainText("| ---");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
});

test.describe("Sincronizar con Shopify · admin", () => {
  test.use({ storageState: AUTH.admin });
  test.skip(({ isMobile }) => isMobile, "Basta una vez en escritorio.");

  test("aparece en Más acciones de Productos y la página muestra el botón e historial", async ({ page }) => {
    await page.goto("/admin/productos");
    await page.getByText("Más acciones").click();
    await page.getByRole("menuitem", { name: "Sincronizar con Shopify" }).click();
    await expect(page).toHaveURL(/\/admin\/productos\/shopify$/);
    await expect(page.getByRole("heading", { level: 1, name: "Sincronizar con Shopify" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sincronizar con Shopify" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Simular (sin escribir)" })).toBeEnabled();
    await expect(page.getByRole("heading", { name: "Historial" })).toBeVisible();
  });
});

test.describe("Sincronizar con Shopify · bloqueos", () => {
  test.skip(({ isMobile }) => isMobile, "Basta una vez en escritorio.");

  test.describe("cliente", () => {
    test.use({ storageState: AUTH.customer });
    test("un cliente no entra a la página ni puede disparar la sincronización", async ({ page, baseURL }) => {
      await page.goto("/admin/productos/shopify");
      await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
      const res = await page.request.post("/api/admin/shopify-sync", { data: { dryRun: true }, headers: { Origin: new URL(baseURL ?? "http://localhost:3005").origin } });
      expect(res.status()).toBe(403);
    });
  });

  test("anónimo y cron sin secreto: 401", async ({ request }) => {
    expect((await request.post("/api/admin/shopify-sync", { data: {} })).status()).toBe(401);
    expect((await request.get("/api/cron/shopify-sync")).status()).toBe(401);
    expect((await request.get("/api/cron/shopify-sync", { headers: { Authorization: "Bearer secreto-falso-e2e" } })).status()).toBe(401);
  });
});
