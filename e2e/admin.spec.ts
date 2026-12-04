import { test, expect, AUTH, adminNav } from "./helpers";

/**
 * Panel de administración: SOLO navegación y lectura. Nunca se envían formularios que
 * modifiquen productos, colecciones, descuentos, ajustes ni pedidos ajenos.
 */
const ROUTES: Array<[string, string, RegExp]> = [
  ["Inicio", "/admin", /^Inicio$/],
  ["Pedidos", "/admin/pedidos", /^Pedidos$/],
  ["Pagos", "/admin/pagos", /^Pagos · Flow$/],
  ["Productos", "/admin/productos", /^Productos$/],
  ["Inventario", "/admin/productos/inventario", /^Inventario$/],
  ["Clientes", "/admin/clientes", /^Clientes$/],
  ["Informes y estadísticas", "/admin/analiticas", /^Informes y estadísticas$/],
  ["Colecciones", "/admin/colecciones", /^Colecciones$/],
  ["Descuentos", "/admin/descuentos", /^Descuentos$/],
  ["Notificaciones", "/admin/correo", /^Notificaciones$/],
  ["General", "/admin/configuracion", /^Configuración$/],
  ["Detalles de la tienda", "/admin/configuracion/tienda", /^Detalles de la tienda$/],
];

test.describe("Panel de administración", () => {
  test.use({ storageState: AUTH.admin });

  for (const [label, url, h1] of ROUTES) {
    test(`${label} carga y queda marcado en el menú`, async ({ page }) => {
      const res = await page.goto(url);
      expect(res?.status()).toBe(200);
      await expect(page).toHaveURL(new RegExp(`${url.replace(/[()]/g, "\\$&")}$`));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1);
      const nav = await adminNav(page);
      await expect(nav.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
    });
  }

  test("Mercado Pago (histórico) sigue cargando, pero ya no está en el menú", async ({ page }) => {
    const res = await page.goto("/admin/mercadopago");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Mercado Pago \(histórico\)$/);
    const nav = await adminNav(page);
    await expect(nav.getByRole("link", { name: /Mercado Pago/ })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Pagos", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("el menú lateral navega entre secciones", async ({ page }) => {
    await page.goto("/admin");
    await (await adminNav(page)).getByRole("link", { name: "Productos", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/productos$/);
    await page.waitForLoadState("networkidle"); // en móvil, el cajón se cierra al terminar la navegación
    // La sección activa despliega sus subítems (Colecciones, Inventario, Importar).
    const nav = await adminNav(page);
    await expect(nav.getByRole("link", { name: "Colecciones", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Inventario", exact: true })).toBeVisible();
    await nav.getByRole("link", { name: "Pedidos", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/pedidos$/);
  });

  test("barra superior: Ver tienda, bandeja de avisos y menú de usuario", async ({ page }) => {
    await page.goto("/admin");
    await expect(page.getByRole("link", { name: /Ver tienda/ }).first()).toHaveAttribute("href", "/");
    // Campana: abre la bandeja de avisos (como Shopify); Esc la cierra.
    const bell = page.getByRole("button", { name: /^Avisos/ }).locator("visible=true").first();
    await bell.click();
    const inbox = page.getByRole("dialog", { name: "Avisos" });
    await expect(inbox.getByRole("link", { name: "Ver todos los pedidos" })).toHaveAttribute("href", "/admin/pedidos");
    await page.keyboard.press("Escape");
    await expect(inbox).toHaveCount(0);
    await expect(bell).toHaveAttribute("aria-label", "Avisos");
    // En móvil la cuenta vive dentro del menú lateral (cajón), como en Shopify.
    const burger = page.getByRole("button", { name: "Abrir menú" });
    if (await burger.isVisible()) await burger.click();
    await page.getByRole("button", { name: /^Cuenta: / }).click();
    const menu = page.getByRole("menu", { name: "Cuenta" });
    await expect(menu.getByRole("menuitem", { name: "Salir" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });

  test("inicio: lista de configuración con progreso y pendientes", async ({ page }) => {
    await page.goto("/admin");
    const setup = page.getByRole("region", { name: "Configura tu tienda" });
    await expect(setup.getByRole("progressbar", { name: "Pasos completados" })).toBeVisible();
    for (const t of ["Conectar Gmail de la tienda", "Conectar Meta (Facebook e Instagram)", "Conectar TikTok", "Verificar el dominio", "Instalar el Pixel"]) await expect(setup.getByText(t, { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Pendientes" })).toBeVisible();
  });

  test("pedidos: pestañas, filtro por estado y búsqueda", async ({ page }) => {
    await page.goto("/admin/pedidos");
    const tabs = page.getByRole("navigation", { name: "Vistas de pedidos" });
    for (const v of ["Todos", "Sin preparar", "Sin pagar", "Enviados"]) await expect(tabs.getByRole("link", { name: new RegExp(`^${v}`) })).toBeVisible();
    await tabs.getByRole("link", { name: /^Sin pagar/ }).click();
    await expect(page).toHaveURL(/vista=sin-pagar/);
    for (const b of await page.locator('.atable tbody td[data-col="estado"] .tag').allTextContents()) expect(b).toBe("Esperando pago");

    await page.goto("/admin/pedidos?estado=cancelled");
    for (const b of await page.locator('.atable tbody td[data-col="estado"] .tag').allTextContents()) expect(b).toBe("Cancelado");

    await page.goto("/admin/pedidos");
    const firstNumber = (await page.locator(".atable tbody tr td:nth-child(2) a").first().textContent())?.replace("#", "").trim();
    const search = page.getByRole("searchbox", { name: "Buscar pedidos por número, correo o nombre" });
    if (firstNumber) {
      await search.fill(firstNumber);
      await search.press("Enter");
      await expect(page).toHaveURL(new RegExp(`q=${firstNumber}`));
      await expect(page.locator(".atable tbody tr td:nth-child(2) a", { hasText: `#${firstNumber}` })).toBeVisible();
    }
    await page.getByRole("searchbox", { name: "Buscar pedidos por número, correo o nombre" }).fill("zz-sin-resultados-e2e");
    await page.getByRole("searchbox", { name: "Buscar pedidos por número, correo o nombre" }).press("Enter");
    await expect(page.getByText("No hay pedidos con estos filtros.")).toBeVisible();
  });

  test("pedidos: seleccionar muestra la barra de acciones masivas (sin aplicar nada)", async ({ page }) => {
    await page.goto("/admin/pedidos");
    await page.getByRole("navigation", { name: "Vistas de pedidos" }).waitFor();
    const box = page.getByRole("checkbox", { name: /^Seleccionar pedido #/ }).first();
    test.skip((await box.count()) === 0, "No hay pedidos.");
    await box.check();
    const bar = page.getByRole("region", { name: "Acciones masivas" });
    await expect(bar).toBeVisible();
    await expect(bar.getByText("1 pedido seleccionado")).toBeVisible();
    await expect(bar.getByRole("button", { name: "Marcar como enviado" })).toBeVisible();
    await box.uncheck();
    await expect(bar).toHaveCount(0);
  });

  test("pedidos: el detalle de un pedido carga (solo lectura)", async ({ page }) => {
    await page.goto("/admin/pedidos");
    await page.getByRole("navigation", { name: "Vistas de pedidos" }).waitFor();
    const link = page.locator(".atable tbody tr td:nth-child(2) a").first();
    test.skip((await link.count()) === 0, "No hay pedidos.");
    const number = (await link.textContent())?.trim() ?? "";
    await link.click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Pedido ${number}`);
    await expect(page.getByRole("link", { name: "Volver a Pedidos" })).toBeVisible();
    for (const t of ["Cliente", "Cronología", "Estado y notas internas"]) await expect(page.getByRole("heading", { level: 2, name: t, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Imprimir guía de despacho" })).toHaveAttribute("href", /\/albaran$/);
  });

  test("productos: filtrar por tipo y buscar por SKU (vista lista)", async ({ page }) => {
    await page.goto("/admin/productos");
    await page.getByRole("radio", { name: "Lista" }).click();
    await expect(page.locator(".atable")).toBeVisible();
    await page.getByRole("navigation", { name: "Tipo" }).getByRole("link", { name: "Sol", exact: true }).click();
    await expect(page).toHaveURL(/tipo=sol/);
    await expect(page.locator(".atable tbody tr").first()).toBeVisible();
    const kinds = await page.locator(".atable tbody tr td:nth-child(7)").allTextContents();
    expect(kinds.length).toBeGreaterThan(0);
    for (const k of kinds) expect(k).toBe("Sol");

    const sku = ((await page.locator(".atable tbody tr td:nth-child(9)").first().textContent()) ?? "").trim();
    const search = page.getByRole("searchbox", { name: "Buscar por nombre o SKU" });
    await search.fill(sku);
    await search.press("Enter");
    await expect(page).toHaveURL(/q=/);
    await expect(page.locator(".atable tbody tr td:nth-child(9)", { hasText: sku }).first()).toBeVisible();
  });

  test("productos: la lista es la vista por defecto (como Shopify) y se recuerda lista/tarjetas", async ({ page }) => {
    await page.goto("/admin/productos");
    await page.evaluate(() => localStorage.removeItem("allister.admin.products.view"));
    await page.reload();
    await expect(page.getByRole("radio", { name: "Lista" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".atable")).toBeVisible();
    await expect(page.locator(".atable thead")).toContainText("Inventario");
    const grid = page.getByRole("list", { name: "Productos" });
    await page.getByRole("radio", { name: "Tarjetas" }).click();
    await expect(grid).toBeVisible();
    expect(await grid.locator(".acardp").count()).toBeGreaterThan(0);
    await expect(grid.locator(".acardp .apill").first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole("radio", { name: "Tarjetas" })).toHaveAttribute("aria-checked", "true");
    await expect(grid).toBeVisible();
    // Productos con opciones (Filtro Azul) muestran la etiqueta "Aumento".
    await page.goto("/admin/productos?tipo=optico");
    await expect(page.locator(".acardp .apill--opt", { hasText: "Aumento" }).first()).toBeVisible();
    await page.getByRole("radio", { name: "Lista" }).click();
    await expect(page.locator(".atable")).toBeVisible();
  });

  test("productos: clic en una tarjeta abre el editor sin guardar nada", async ({ page }) => {
    await page.goto("/admin/productos?tipo=optico");
    await page.getByRole("radio", { name: "Tarjetas" }).click();
    const card = page.locator(".acardp__link").first();
    const name = ((await card.locator(".acardp__name").textContent()) ?? "").trim();
    await card.click();
    await expect(page).toHaveURL(/\/admin\/productos\/[0-9a-f-]{36}/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(page.getByRole("link", { name: "Ver en la tienda ↗" })).toHaveAttribute("href", /^\/lentes\//);
    for (const t of ["Título y descripción", "Precio", "Inventario", "Organización", "Opciones", "Características de los cristales", "Vista previa en buscadores"]) {
      await expect(page.getByRole("heading", { level: 2, name: t, exact: true })).toBeVisible();
    }
    // Como Shopify: "Estado" (Activo / Borrador) en la columna derecha; se guarda con el resto.
    await expect(page.getByRole("combobox", { name: "Estado" })).toBeVisible();
    for (const t of ["Estado", "Multimedia"]) await expect(page.getByRole("heading", { level: 2, name: t, exact: true })).toBeVisible();
    // La barra "Cambios sin guardar" aparece al editar y desaparece al descartar (no se guarda nada).
    await expect(page.getByRole("region", { name: "Guardar cambios" })).toHaveCount(0);
    await page.waitForLoadState("networkidle"); // el formulario debe estar hidratado para detectar el cambio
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
