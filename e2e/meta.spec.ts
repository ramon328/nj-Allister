import { test, expect, AUTH } from "./helpers";

/**
 * Vista de Meta del panel: SOLO lectura. Nunca se conecta, publica en Instagram ni cambia anuncios.
 * Supone que la tienda de pruebas no tiene Meta conectado (o que falta el secreto de la app).
 */
test.describe("Canales → Meta (admin)", () => {
  test.use({ storageState: AUTH.admin });

  test("el hub muestra las tarjetas de Meta y TikTok y el seguimiento", async ({ page }) => {
    const res = await page.goto("/admin/canales");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Meta · Facebook e Instagram" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "TikTok", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Seguimiento y catálogos" })).toBeVisible();
  });

  test("/admin/canales/meta ofrece “Conectar con Meta” cuando no está conectado", async ({ page }) => {
    const res = await page.goto("/admin/canales/meta");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Meta", exact: true, level: 1 })).toBeVisible();
    await expect(page.getByText("Conectar con Meta", { exact: true })).toBeVisible();
    await expect(page.getByText("Sin conectar")).toBeVisible();
    // Sin el secreto de la app, el panel lo dice claramente (y el botón queda deshabilitado).
    if (!process.env.META_APP_SECRET) {
      await expect(page.getByText(/Falta META_APP_SECRET/)).toBeVisible();
      await expect(page.getByRole("button", { name: "Conectar con Meta" })).toBeDisabled();
    }
  });

  test("publicar pide conectar primero", async ({ page }) => {
    await page.goto("/admin/canales/meta/publicar");
    await expect(page.getByText(/Primero conecta Meta/)).toBeVisible();
  });
});

test.describe("Canales → Meta (acceso)", () => {
  test("sin sesión, /admin/canales/meta redirige al login", async ({ page }) => {
    await page.goto("/admin/canales/meta");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fcanales%2Fmeta/);
  });

  test("sin sesión, /api/admin/meta/conectar no inicia OAuth", async ({ request }) => {
    const res = await request.get("/api/admin/meta/conectar", { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    expect(res.headers().location).toMatch(/\/login\?next=\/admin\/canales\/meta$/);
    expect(res.headers()["set-cookie"] ?? "").not.toMatch(/oauth/i);
  });

  test("sin sesión, el callback no guarda nada", async ({ request }) => {
    const res = await request.get("/api/admin/meta/callback?code=x&state=y", { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    expect(res.headers().location).toMatch(/\/login/);
  });

  test.describe("con sesión de cliente", () => {
    test.use({ storageState: AUTH.customer });
    test("un cliente no entra a la vista de Meta", async ({ page }) => {
      await page.goto("/admin/canales/meta");
      await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
    });
    test("un cliente no puede iniciar OAuth", async ({ request }) => {
      const res = await request.get("/api/admin/meta/conectar", { maxRedirects: 0 });
      expect(res.status()).toBe(303);
      expect(res.headers().location).toMatch(/\/login\?next=/);
    });
  });
});
