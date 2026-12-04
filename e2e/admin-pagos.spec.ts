import { test, expect, AUTH, adminNav } from "./helpers";

/**
 * /admin/pagos (Pagos · Flow). Base REAL: solo lectura. Nunca se hace un reembolso;
 * "Sincronizar" solo consulta a Flow (concilia únicamente pedidos pendientes con pago aprobado).
 */
test.describe("Pagos · Flow (admin)", () => {
  test.use({ storageState: AUTH.admin, permissions: ["clipboard-read", "clipboard-write"] });

  test("carga, queda marcada en el menú y reemplaza a Mercado Pago", async ({ page }) => {
    const res = await page.goto("/admin/pagos");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pagos · Flow");
    const nav = await adminNav(page);
    await expect(nav.getByRole("link", { name: "Pagos", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: /Mercado Pago/ })).toHaveCount(0);
  });

  test("tarjeta de conexión: credenciales válidas, ambiente y URLs para Flow", async ({ page }) => {
    await page.goto("/admin/pagos");
    const card = page.getByRole("region", { name: "Conexión con Flow" });
    await expect(card).toBeVisible();
    await expect(card.getByText("Configuradas")).toBeVisible();
    await expect(card.getByText(/^(Producción|Sandbox \(pruebas\))$/)).toBeVisible();
    // Prueba en vivo con una consulta firmada de solo lectura.
    await expect(card.getByText("Credenciales válidas")).toBeVisible({ timeout: 20_000 });
    await card.getByText("Detalles técnicos (para soporte)").click();
    await expect(card.getByText(/\/api\/webhooks\/flow$/)).toBeVisible();
    await expect(card.getByText(/\/api\/flow\/retorno$/)).toBeVisible();
    await expect(card.getByText(/\/api\/webhooks\/flow-refund$/)).toBeVisible();
    await expect(card.getByRole("link", { name: "Abrir panel de Flow" })).toHaveAttribute("href", "https://www.flow.cl/app/web/login.php");
    await card.getByRole("button", { name: "Copiar URL de confirmación (webhook)" }).click();
    await expect(card.getByRole("button", { name: "Copiar URL de confirmación (webhook)" })).toHaveText("Copiado");
  });

  test("indicadores y tabla de pagos (o estado vacío)", async ({ page }) => {
    await page.goto("/admin/pagos");
    for (const k of ["Cobrado hoy", "Últimos 7 días", "Últimos 30 días", "Tasa de pago 30 días"]) await expect(page.locator(".kpi span", { hasText: k })).toBeVisible();
    const table = page.locator("table.atable--pay");
    await expect(table.getByRole("columnheader", { name: "En Flow" })).toBeAttached();
    const rows = table.locator("tbody tr");
    const first = rows.first();
    if ((await first.locator(".atable__empty").count()) > 0) {
      await expect(first).toContainText("Aún no hay pedidos cobrados con Flow");
      return;
    }
    // Estado en Flow resuelto (sin esqueletos de carga) y acciones de solo lectura.
    await expect(table.locator(".skel")).toHaveCount(0, { timeout: 25_000 });
    await expect(first.locator("td").nth(5).locator(".tag")).toHaveText(/Pendiente|Pagado|Rechazado|Anulado|No encontrado|Sin respuesta/);
    await expect(first.getByRole("link", { name: /^Ver pedido #\d+$/ })).toHaveAttribute("href", /\/admin\/pedidos\/[0-9a-f-]{36}$/);
    await expect(first.getByRole("button", { name: /^Sincronizar pedido #\d+ con Flow$/ })).toBeVisible();
  });

  test("un admin (no superadmin) no ve Reembolsar", async ({ page }) => {
    await page.goto("/admin/pagos");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pagos · Flow");
    await expect(page.getByRole("button", { name: "Reembolsar" })).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Los reembolsos los hace un superadmin.", { exact: false })).toBeVisible();
  });

  test("filtros: estado, fechas y búsqueda; sin resultados muestra estado vacío", async ({ page }) => {
    await page.goto("/admin/pagos");
    const filters = page.getByRole("search", { name: "Filtrar pagos" });
    await filters.getByLabel("Estado del pedido").selectOption("cancelled");
    await filters.getByLabel("Desde").fill("2026-01-01");
    await filters.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(/estado=cancelled/);
    await expect(page).toHaveURL(/desde=2026-01-01/);
    for (const b of await page.locator("table.atable--pay tbody td:nth-child(5) .tag").allTextContents()) expect(b).toBe("Cancelado");

    await page.goto("/admin/pagos?q=zz-sin-resultados-e2e%40nada.cl");
    await expect(page.getByText("No hay pagos con estos filtros.")).toBeVisible();
    await page.getByRole("link", { name: "Limpiar" }).click();
    await expect(page).toHaveURL(/\/admin\/pagos$/);
  });

  test("Sincronizar consulta a Flow y responde", async ({ page }) => {
    await page.goto("/admin/pagos?estado=cancelled");
    const btn = page.getByRole("button", { name: /^Sincronizar pedido #\d+ con Flow$/ }).first();
    test.skip((await btn.count()) === 0, "No hay pedidos Flow cancelados.");
    // Un pedido cancelado nunca se concilia: solo se consulta y se refresca la vista.
    await btn.click();
    await expect(page.locator(".payact__msg").first()).toHaveText(/Sincronizado|No se pudo consultar/, { timeout: 25_000 });
  });

  test("detalle de un pedido Flow: bloque de pago sin reembolso para admin", async ({ page }) => {
    await page.goto("/admin/pagos");
    const link = page.getByRole("link", { name: /^Ver pedido #\d+$/ }).first();
    test.skip((await link.count()) === 0, "No hay pedidos Flow.");
    await link.click();
    await expect(page).toHaveURL(/\/admin\/pedidos\/[0-9a-f-]{36}$/);
    const panel = page.getByRole("region", { name: "Pago con Flow" });
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Estado en Flow")).toBeVisible();
    await expect(panel.getByText("N° Flow")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Reembolsar" })).toHaveCount(0);
    await expect(page.getByText("Reembolso Mercado Pago")).toHaveCount(0);
  });
});

test.describe("Pagos · Flow — acceso", () => {
  test("sin sesión redirige al login", async ({ page }) => {
    await page.goto("/admin/pagos");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
  });

  test.describe("con sesión de cliente", () => {
    test.use({ storageState: AUTH.customer });
    test("un cliente no entra a Pagos", async ({ page }) => {
      await page.goto("/admin/pagos");
      await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
      await expect(page.getByRole("heading", { name: "Pagos · Flow" })).toHaveCount(0);
    });
  });

  test("el aviso de reembolsos ignora tokens inválidos y no expone datos", async ({ request }) => {
    const get = await request.get("/api/webhooks/flow-refund");
    expect(get.status()).toBe(200);
    expect(await get.json()).toEqual({ ok: true, service: "flow-refund-webhook" });
    const post = await request.post("/api/webhooks/flow-refund", { form: { token: "x' or 1=1" } });
    expect(post.status()).toBe(200);
    expect(await post.json()).toEqual({ received: true });
  });
});
