import { test, expect } from "@playwright/test";

/** Endpoints públicos y su seguridad básica (sin navegador). */
test.describe("API y seguridad", () => {
  test.skip(({ isMobile }) => isMobile, "Pruebas HTTP: basta una vez.");

  test("GET /api/webhooks/flow responde ok", async ({ request }) => {
    const res = await request.get("/api/webhooks/flow");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "flow-webhook" });
  });

  test("POST /api/webhooks/flow con token inválido no hace nada y responde 200", async ({ request }) => {
    const res = await request.post("/api/webhooks/flow", { form: { token: "x" } });
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  test("/api/flow/retorno sin token (o con token inválido) redirige a /pedido", async ({ request }) => {
    for (const url of ["/api/flow/retorno", "/api/flow/retorno?token=<script>"]) {
      const res = await request.get(url, { maxRedirects: 0 });
      expect(res.status(), url).toBe(303);
      expect(new URL(res.headers().location).pathname).toBe("/pedido");
    }
    const post = await request.post("/api/flow/retorno", { form: { token: "" }, maxRedirects: 0 });
    expect(post.status()).toBe(303);
    expect(new URL(post.headers().location).pathname).toBe("/pedido");
  });

  test("/api/cuenta/resumen sin sesión devuelve user null y no se cachea", async ({ request }) => {
    const res = await request.get("/api/cuenta/resumen");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ user: null, favorites: [] });
    expect(res.headers()["cache-control"]).toContain("no-store");
  });

  test("/api/cron/mantenimiento sin secreto (o con uno falso) responde 401", async ({ request }) => {
    expect((await request.get("/api/cron/mantenimiento")).status()).toBe(401);
    const res = await request.get("/api/cron/mantenimiento", { headers: { Authorization: "Bearer secreto-falso-e2e" } });
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  test("/api/buscar responde JSON para una búsqueda corta", async ({ request }) => {
    const res = await request.get("/api/buscar?q=sol");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");
  });
});
