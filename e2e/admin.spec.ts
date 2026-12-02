import { test, expect, AUTH } from "./helpers";

/**
 * Panel de administración: SOLO navegación y lectura. Nunca se envían formularios que
 * modifiquen productos, colecciones, descuentos, ajustes ni pedidos ajenos.
 */
const ROUTES: Array<[string, string, RegExp]> = [
  ["Resumen", "/admin", /^Resumen$/],
  ["Pedidos", "/admin/pedidos", /^Pedidos$/],
  ["Pagos", "/admin/pagos", /^Pagos · Flow$/],
  ["Productos", "/admin/productos", /^Productos$/],
  ["Colecciones", "/admin/colecciones", /^Colecciones$/],
  ["Descuentos", "/admin/descuentos", /^Códigos de descuento$/],
  ["Correo", "/admin/correo", /^Correo$/],
  ["Configuración", "/admin/configuracion", /^Configuración$/],
];

test.describe("Panel de administración", () => {
  test.use({ storageState: AUTH.admin });

  for (const [label, url, h1] of ROUTES) {
    test(`${label} carga y queda marcado en el menú`, async ({ page }) => {
      const res = await page.goto(url);
      expect(res?.status()).toBe(200);
      await expect(page).toHaveURL(new RegExp(`${url.replace(/[()]/g, "\\$&")}$`));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1);
      await expect(page.getByRole("navigation", { name: "Administración" }).getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
    });
  }

  test("Mercado Pago (histórico) sigue cargando, pero ya no está en el menú", async ({ page }) => {
    const res = await page.goto("/admin/mercadopago");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Mercado Pago \(histórico\)$/);
    await expect(page.getByRole("navigation", { name: "Administración" }).getByRole("link", { name: /Mercado Pago/ })).toHaveCount(0);
  });

  test("el menú lateral navega entre secciones", async ({ page }) => {
    await page.goto("/admin");
    await page.getByRole("navigation", { name: "Administración" }).getByRole("link", { name: "Productos", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/productos$/);
    await page.getByRole("navigation", { name: "Administración" }).getByRole("link", { name: "Pedidos", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/pedidos$/);
  });

  test("pedidos: filtrar por estado y buscar", async ({ page }) => {
    await page.goto("/admin/pedidos");
    await page.getByRole("navigation", { name: "Estado" }).getByRole("link", { name: "Cancelado" }).click();
    await expect(page).toHaveURL(/estado=cancelled/);
    const badges = await page.locator(".atable tbody td .tag").allTextContents();
    for (const b of badges) expect(b).toBe("Cancelado");

    await page.goto("/admin/pedidos");
    const firstNumber = (await page.locator(".atable tbody tr td:first-child a").first().textContent())?.replace("#", "").trim();
    const search = page.getByRole("searchbox", { name: "Buscar pedidos por número, correo o nombre" });
    if (firstNumber) {
      await search.fill(firstNumber);
      await search.press("Enter");
      await expect(page).toHaveURL(new RegExp(`q=${firstNumber}`));
      await expect(page.locator(".atable tbody tr td:first-child a", { hasText: `#${firstNumber}` })).toBeVisible();
    }
    await page.getByRole("searchbox", { name: "Buscar pedidos por número, correo o nombre" }).fill("zz-sin-resultados-e2e");
    await page.getByRole("searchbox", { name: "Buscar pedidos por número, correo o nombre" }).press("Enter");
    await expect(page.getByText("No hay pedidos con estos filtros.")).toBeVisible();
  });

  test("pedidos: el detalle de un pedido carga (solo lectura)", async ({ page }) => {
    await page.goto("/admin/pedidos");
    const link = page.locator(".atable tbody tr td:first-child a").first();
    test.skip((await link.count()) === 0, "No hay pedidos.");
    const number = (await link.textContent())?.trim() ?? "";
    await link.click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Pedido ${number}`);
    await expect(page.getByRole("link", { name: "← Pedidos" })).toBeVisible();
  });

  test("productos: filtrar por tipo y buscar por SKU (vista lista)", async ({ page }) => {
    await page.goto("/admin/productos");
    await page.getByRole("radio", { name: "Lista" }).click();
    await expect(page.locator(".atable")).toBeVisible();
    await page.getByRole("navigation", { name: "Tipo" }).getByRole("link", { name: "Sol", exact: true }).click();
    await expect(page).toHaveURL(/tipo=sol/);
    await expect(page.locator(".atable tbody tr").first()).toBeVisible();
    const kinds = await page.locator(".atable tbody tr td:nth-child(4)").allTextContents();
    expect(kinds.length).toBeGreaterThan(0);
    for (const k of kinds) expect(k).toBe("Sol");

    const sku = ((await page.locator(".atable tbody tr td:nth-child(3)").first().textContent()) ?? "").trim();
    const search = page.getByRole("searchbox", { name: "Buscar por nombre o SKU" });
    await search.fill(sku);
    await search.press("Enter");
    await expect(page).toHaveURL(/q=/);
    await expect(page.locator(".atable tbody tr td:nth-child(3)", { hasText: sku }).first()).toBeVisible();
  });

  test("productos: la grilla de tarjetas es la vista por defecto y se recuerda lista/tarjetas", async ({ page }) => {
    await page.goto("/admin/productos");
    await page.evaluate(() => localStorage.removeItem("allister.admin.products.view"));
    await page.reload();
    const grid = page.getByRole("list", { name: "Productos" });
    await expect(grid).toBeVisible();
    expect(await grid.locator(".acardp").count()).toBeGreaterThan(0);
    await expect(grid.locator(".acardp .apill").first()).toBeVisible();
    await page.getByRole("radio", { name: "Lista" }).click();
    await expect(page.locator(".atable")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("radio", { name: "Lista" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".atable")).toBeVisible();
    await page.getByRole("radio", { name: "Tarjetas" }).click();
    await expect(grid).toBeVisible();
    // Productos con opciones (Filtro Azul) muestran la etiqueta "Aumento".
    await page.goto("/admin/productos?tipo=optico");
    await expect(page.locator(".acardp .apill--opt", { hasText: "Aumento" }).first()).toBeVisible();
  });

  test("productos: clic en una tarjeta abre el editor sin guardar nada", async ({ page }) => {
    await page.goto("/admin/productos?tipo=optico");
    const card = page.locator(".acardp__link").first();
    const name = ((await card.locator(".acardp__name").textContent()) ?? "").trim();
    await card.click();
    await expect(page).toHaveURL(/\/admin\/productos\/[0-9a-f-]{36}/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(page.getByRole("link", { name: "Ver en la tienda ↗" })).toHaveAttribute("href", /^\/lentes\//);
    for (const t of ["Título y descripción", "Precio", "Inventario", "Organización", "Opciones", "Características de los cristales", "Vista previa en buscadores"]) {
      await expect(page.getByRole("heading", { level: 2, name: t, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("switch")).toBeVisible();
    // La barra "Cambios sin guardar" aparece al editar y desaparece al descartar (no se guarda nada).
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toHaveCount(0);
    await page.getByLabel("Precio (CLP)").fill("1");
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toBeVisible();
    await page.getByRole("button", { name: "Descartar" }).click();
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toHaveCount(0);
  });

  test("correo: muestra la vista previa en un iframe", async ({ page }) => {
    await page.goto("/admin/correo");
    // La vista previa vive dentro del desplegable de cada plantilla (abrirlo no guarda nada).
    await page.getByText("Editar textos, vista previa y prueba").first().click();
    const frame = page.getByTitle("Vista previa del correo con datos de ejemplo");
    await expect(frame).toBeVisible({ timeout: 20_000 });
    await expect(page.frameLocator('iframe[title="Vista previa del correo con datos de ejemplo"]').locator("body")).not.toBeEmpty();
  });
});

test.describe("Panel de administración — acceso", () => {
  test("sin sesión, /admin redirige al login", async ({ page }) => {
    await page.goto("/admin/pedidos");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fpedidos/);
    await expect(page.getByRole("heading", { name: "Panel de administración" })).toBeVisible();
  });

  test.describe("con sesión de cliente", () => {
    test.use({ storageState: AUTH.customer });
    test("un cliente no entra al panel", async ({ page }) => {
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
      await expect(page.getByRole("navigation", { name: "Administración" })).toHaveCount(0);
    });
  });

  test("sin sesión, /api/admin/correo/google no inicia OAuth", async ({ request }) => {
    const res = await request.get("/api/admin/correo/google", { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    expect(res.headers().location).toMatch(/\/login\?next=\/admin\/correo$/);
    expect(res.headers()["set-cookie"] ?? "").not.toMatch(/oauth/i);
  });
});
