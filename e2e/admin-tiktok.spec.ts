import { test, expect, AUTH } from "./helpers";

/** /admin/canales/tiktok: solo lectura. Nunca inicia OAuth real ni llama a TikTok. */
const CONFIGURED = Boolean(process.env.TIKTOK_APP_ID && process.env.TIKTOK_APP_SECRET);

test.describe("Admin · TikTok", () => {
  test.use({ storageState: AUTH.admin });

  test("sin app configurada muestra la lista de pasos con la redirect URI", async ({ page }) => {
    test.skip(CONFIGURED, "La app de TikTok está configurada en este entorno.");
    await page.goto("/admin/canales/tiktok");
    await expect(page.getByRole("heading", { level: 1, name: "TikTok" })).toBeVisible();
    // Aviso simple para la dueña; la guía técnica queda plegada.
    await expect(page.getByText(/TikTok todavía no está activado/)).toBeVisible();
    await page.getByText("Detalles técnicos (para soporte)").click();
    await expect(page.getByRole("heading", { name: /Configurar TikTok/ })).toBeVisible();
    await expect(page.getByText("/api/admin/tiktok/callback").first()).toBeVisible();
    await expect(page.getByText("TIKTOK_APP_ID", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Conectar TikTok Ads" })).toHaveCount(0);
  });

  test("conectar sin app configurada vuelve al panel con error de configuración", async ({ request }) => {
    test.skip(CONFIGURED, "La app de TikTok está configurada en este entorno.");
    const res = await request.get("/api/admin/tiktok/conectar", { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    expect(res.headers().location).toMatch(/\/admin\/canales\/tiktok\?error=config$/);
  });
});

test.describe("Admin · TikTok — acceso", () => {
  test("sin sesión, conectar y callback no inician OAuth", async ({ request }) => {
    for (const path of ["/api/admin/tiktok/conectar", "/api/admin/tiktok/callback?auth_code=x&state=y"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(303);
      expect(res.headers().location, path).toMatch(/\/login\?next=\/admin\/canales\/tiktok$/);
      expect(res.headers()["set-cookie"] ?? "", path).not.toMatch(/tiktok_oauth/i);
    }
  });

  test.describe("con sesión de cliente", () => {
    test.use({ storageState: AUTH.customer });
    test("un cliente no entra a TikTok ni inicia la conexión", async ({ page, request }) => {
      await page.goto("/admin/canales/tiktok");
      await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
      const res = await request.get("/api/admin/tiktok/conectar", { maxRedirects: 0 });
      expect(res.status()).toBe(303);
      expect(res.headers().location).toMatch(/\/login\?next=\/admin\/canales\/tiktok$/);
    });
  });
});
