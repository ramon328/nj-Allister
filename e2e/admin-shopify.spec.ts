import { test, expect, AUTH, isMobile } from "./helpers";

/**
 * Panel estilo Shopify: buscador ⌘K, Clientes, Analíticas, Inventario y albarán.
 * Base REAL: solo lectura. No se guarda ninguna nota ni se cambia ningún pedido.
 */
test.describe("Panel estilo Shopify", () => {
  test.use({ storageState: AUTH.admin });

  test("buscador ⌘K: abre con el atajo, filtra páginas y navega con el teclado", async ({ page }) => {
    await page.goto("/admin");
    await expect(page.getByRole("button", { name: /^Buscar/ })).toBeVisible();
    await page.keyboard.press("Control+k");
    const dlg = page.getByRole("dialog", { name: "Buscar en el panel" });
    await expect(dlg).toBeVisible();
    const input = dlg.getByRole("combobox", { name: "Buscar" });
    await expect(input).toBeFocused();
    await input.fill("clientes");
    await expect(dlg.getByRole("option", { name: /Clientes/ }).first()).toBeVisible();
    await input.press("Enter");
    await expect(page).toHaveURL(/\/admin\/clientes$/);
    await expect(dlg).toBeHidden();
  });

  test("buscador ⌘K: encuentra productos por SKU y pedidos por número", async ({ page }) => {
    await page.goto("/admin/productos?orden=nombre");
    await page.getByRole("radio", { name: "Lista" }).click();
    const sku = ((await page.locator(".atable tbody tr td:nth-child(9)").first().textContent()) ?? "").trim();
    await page.getByRole("button", { name: /^Buscar/ }).click();
    const dlg = page.getByRole("dialog", { name: "Buscar en el panel" });
    await dlg.getByRole("combobox", { name: "Buscar" }).fill(sku);
    await expect(dlg.getByRole("option", { name: new RegExp(sku) }).first()).toBeVisible({ timeout: 15_000 });
    await dlg.getByRole("combobox", { name: "Buscar" }).press("Escape");
    await expect(dlg).toBeHidden();

    await page.goto("/admin/pedidos");
    const num = ((await page.locator(".atable tbody tr td:nth-child(2) a").first().textContent()) ?? "").trim();
    test.skip(!num, "No hay pedidos.");
    await page.getByRole("button", { name: /^Buscar/ }).click();
    await dlg.getByRole("combobox", { name: "Buscar" }).fill(num);
    await expect(dlg.getByRole("option", { name: new RegExp(`Pedido ${num}`) })).toBeVisible({ timeout: 15_000 });
    await dlg.getByRole("option", { name: new RegExp(`Pedido ${num}`) }).click();
    await expect(page).toHaveURL(/\/admin\/pedidos\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Pedido ${num}`);
  });

  test("clientes: segmentos, búsqueda y ficha con pedidos, direcciones y notas", async ({ page }) => {
    await page.goto("/admin/clientes");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Clientes");
    const tabs = page.getByRole("navigation", { name: "Segmentos de clientes" });
    for (const t of ["Todos", "Compradores", "Recurrentes", "Con cuenta", "Sin compra"]) await expect(tabs.getByRole("link", { name: new RegExp(`^${t}`) })).toBeVisible();
    await tabs.waitFor();
    const first = page.locator(".atable tbody tr td:first-child a").first();
    test.skip((await first.count()) === 0, "No hay clientes.");
    const email = ((await page.locator(".atable tbody tr td:first-child small").first().textContent()) ?? "").split(" · ")[0].trim();
    await page.getByRole("searchbox", { name: "Buscar clientes" }).fill(email);
    await page.getByRole("searchbox", { name: "Buscar clientes" }).press("Enter");
    await expect(page.locator(".atable tbody tr")).toHaveCount(1);
    await page.locator(".atable tbody tr td:first-child a").first().click();
    await expect(page).toHaveURL(/\/admin\/clientes\/[A-Za-z0-9_-]+$/);
    await expect(page.getByRole("link", { name: "Volver a Clientes" })).toBeVisible();
    for (const h of ["Contacto", "Direcciones", "Notas"]) await expect(page.getByRole("heading", { level: 2, name: h, exact: true })).toBeVisible();
    await expect(page.getByText("Total gastado")).toBeVisible();
    // Editar la nota muestra la barra "Nota sin guardar"; descartar la quita (no se guarda nada).
    const note = page.getByLabel("Nota interna");
    await note.fill(`${await note.inputValue()} e2e`);
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toBeVisible();
    await page.getByRole("button", { name: "Descartar" }).click();
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toHaveCount(0);
  });

  test("clientes: una clave inválida muestra el 404 del panel", async ({ page }) => {
    await page.goto("/admin/clientes/no-es-un-correo");
    await expect(page.getByRole("heading", { name: "No encontramos esta página del panel" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ir al inicio" })).toHaveAttribute("href", "/admin");
  });

  test("analíticas: KPIs, gráfico de ventas con tabla, rankings y períodos", async ({ page }) => {
    await page.goto("/admin/analiticas");
    const kpis = page.getByRole("region", { name: "Indicadores" });
    for (const k of ["Ventas", "Pedidos", "Ticket promedio", "Unidades vendidas"]) await expect(kpis.getByText(k, { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Ventas por día, 30 días/ })).toBeVisible();
    for (const h of ["Productos más vendidos", "Ventas por colección", "Ventas por canal", "Clientes nuevos y recurrentes"]) await expect(page.getByRole("heading", { level: 2, name: h })).toBeVisible();
    await page.getByText("Ver como tabla").click();
    await expect(page.getByRole("columnheader", { name: "Ventas" })).toBeVisible();
    await page.getByRole("navigation", { name: "Período" }).getByRole("link", { name: "90 días" }).click();
    await expect(page).toHaveURL(/dias=90/);
    await expect(page.getByRole("img", { name: /^Ventas por día, 90 días/ })).toBeVisible();
    if (!isMobile(page)) {
      // Pasar el mouse muestra el tooltip con el día.
      const chart = page.getByRole("img", { name: /^Ventas por día/ });
      const box = await chart.boundingBox();
      if (box) await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
      await expect(page.locator('[role="status"]', { hasText: /pedido/ }).first()).toBeVisible();
    }
  });

  test("inventario: vistas de stock y edición en línea visible", async ({ page }) => {
    await page.goto("/admin/productos/inventario");
    const tabs = page.getByRole("navigation", { name: "Vistas de inventario" });
    for (const t of ["Todos", "Stock bajo", "Agotados"]) await expect(tabs.getByRole("link", { name: new RegExp(`^${t}`) })).toBeVisible();
    await expect(page.getByRole("spinbutton", { name: "Stock" }).first()).toBeVisible();
  });

  test("pedido: el albarán imprimible carga sin precios", async ({ page }) => {
    await page.goto("/admin/pedidos");
    await page.getByRole("navigation", { name: "Vistas de pedidos" }).waitFor();
    const link = page.locator(".atable tbody tr td:nth-child(2) a").first();
    test.skip((await link.count()) === 0, "No hay pedidos.");
    const href = await link.getAttribute("href");
    await page.goto(`${href}/albaran`);
    const slip = page.getByRole("article", { name: /^Guía de despacho del pedido #\d+$/ });
    await expect(slip).toBeVisible();
    await expect(slip.getByText("Enviar a")).toBeVisible();
    await expect(slip.getByText(/\$\d/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Imprimir" })).toBeVisible();
  });

  test("colecciones: índice y detalle con barra de cambios (sin guardar)", async ({ page }) => {
    await page.goto("/admin/colecciones");
    const link = page.locator(".atable tbody tr td:nth-child(2) a").first();
    await link.click();
    await expect(page).toHaveURL(/\/admin\/colecciones\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toHaveCount(0);
    await page.getByLabel("Subtítulo").fill("e2e cambio sin guardar");
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toBeVisible();
    await page.getByRole("button", { name: "Descartar" }).click();
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toHaveCount(0);
  });
});
