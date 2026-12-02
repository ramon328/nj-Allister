import { randomBytes, randomUUID } from "node:crypto";
import { test, expect, AUTH, customer, gotoApp } from "./helpers";

test.describe("Seguimiento de pedidos", () => {
  test("datos incorrectos muestran un error genérico (sin revelar si el pedido existe)", async ({ page }) => {
    await gotoApp(page, "/pedido");
    await page.getByLabel("Número de pedido").fill("99999999");
    await page.getByLabel("Correo de la compra").fill(customer().email);
    await page.getByRole("button", { name: "Ver mi pedido" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No encontramos un pedido con ese número y correo." })).toBeVisible();
    await expect(page).toHaveURL(/\/pedido$/);
  });

  test("un correo mal escrito pide revisar los datos", async ({ page }) => {
    await gotoApp(page, "/pedido");
    await page.getByLabel("Número de pedido").fill("1");
    await page.getByLabel("Correo de la compra").fill("no-es-un-correo");
    await page.getByRole("button", { name: "Ver mi pedido" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Revisa el número de pedido y el correo." })).toBeVisible();
  });

  test("un pedido inexistente o con token falso responde 404", async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/status of 404/);
    expect((await page.goto(`/pedido/${randomUUID()}`))?.status()).toBe(404);
    expect((await page.goto(`/pedido/${randomUUID()}?k=${randomBytes(24).toString("hex")}`))?.status()).toBe(404);
    expect((await page.goto("/pedido/no-es-un-uuid"))?.status()).toBe(404);
  });

  test("un pedido real sin token no se muestra: redirige a /pedido", async ({ page, browser, baseURL, consoleGuard }) => {
    consoleGuard.ignore(/status of 404/);
    // El admin (solo lectura) entrega el id de un pedido existente cualquiera.
    const ctx = await browser.newContext({ storageState: AUTH.admin, baseURL });
    const html = await (await ctx.request.get("/admin/pedidos")).text();
    await ctx.close();
    const id = html.match(/href="\/admin\/pedidos\/([0-9a-f-]{36})"/)?.[1];
    test.skip(!id, "No hay pedidos en la base para probar.");

    await page.goto(`/pedido/${id}`);
    await expect(page).toHaveURL(/\/pedido$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Seguir mi");
    // Con un token equivocado tampoco.
    const res = await page.goto(`/pedido/${id}?k=${randomBytes(24).toString("hex")}`);
    expect(res?.status()).toBe(404);
  });
});
