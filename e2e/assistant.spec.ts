import type { Page } from "@playwright/test";
import { test, expect, AUTH } from "./helpers";
import { SseParser, sseEvent } from "../src/lib/ai/sse";
import { computeCompare, computePrice, roundClp } from "../src/features/assistant/pricing";
import { chatRequestSchema } from "../src/features/assistant/types";

/**
 * Asistente IA del panel. SEGURO con la base real: nunca se confirma una propuesta
 * (solo se cancela). Las pruebas que llaman a DeepSeek se saltan si falta DEEPSEEK_API_KEY
 * y corren una sola vez (escritorio) para no gastar ni chocar con el límite de 20 consultas / 10 min.
 */
const HAS_AI = Boolean(process.env.DEEPSEEK_API_KEY);

/** Envía un mensaje y espera la respuesta. Si el límite por admin (20 / 10 min) está agotado, salta la prueba. */
async function ask(page: Page, consoleGuard: { ignore: (re: RegExp) => void }, text: string) {
  consoleGuard.ignore(/status of 429 .*\/api\/admin\/asistente/);
  await page.getByRole("button", { name: "Abrir asistente" }).click();
  const input = page.getByLabel("Mensaje para el asistente");
  await input.fill(text);
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "Enviar" })).toBeVisible({ timeout: 90_000 });
  const error = page.locator(".asist-msg__error");
  if (await error.count()) {
    const msg = (await error.first().textContent()) ?? "";
    test.skip(/Demasiadas consultas/.test(msg), "Límite de consultas del asistente agotado: vuelve a correr en 10 min.");
    throw new Error(`El asistente respondió con error: ${msg}`);
  }
}

test.describe("Asistente: lógica pura", () => {
  test.skip(({ isMobile }) => isMobile, "Sin navegador: basta una vez.");

  test("SseParser arma eventos partidos en varios trozos e ignora comentarios", () => {
    const p = new SseParser();
    expect(p.push(": keep-alive\n\nda")).toEqual([]);
    expect(p.push('ta: {"a":1}\n\ndata: [DONE]')).toEqual(['{"a":1}']);
    expect(p.flush()).toEqual(["[DONE]"]);
    expect(new SseParser().push(sseEvent({ type: "done" }))).toEqual(['{"type":"done"}']);
    expect(new SseParser().push("data: x\r\n\r\n")).toEqual(["x"]);
  });

  test("precios: operaciones, redondeo y precio tachado", () => {
    expect(computePrice(10_000, "porcentaje", -20)).toBe(8_000);
    expect(computePrice(24_990, "monto", -5_000)).toBe(19_990);
    expect(computePrice(10_000, "fijar", 12_345, "10")).toBe(12_350);
    expect(computePrice(1_000, "monto", -2_000)).toBeNull();
    expect(computePrice(9_000_000, "porcentaje", 50)).toBeNull();
    expect(roundClp(24_500, "990")).toBe(24_990);
    expect(roundClp(25_200, "990")).toBe(24_990);
    expect(roundClp(500, "990")).toBe(500);
    // Oferta: el precio actual pasa a ser el tachado.
    expect(computeCompare(20_000, null, 16_000, "usar_precio_anterior")).toBe(20_000);
    expect(computeCompare(20_000, 30_000, 16_000, "usar_precio_anterior")).toBe(30_000);
    // Un tachado que quedaría menor o igual al precio se quita (la base lo exige).
    expect(computeCompare(20_000, 22_000, 25_000, "mantener")).toBeNull();
    expect(computeCompare(20_000, 22_000, 18_000, "quitar")).toBeNull();
  });

  test("la entrada del chat se valida (último mensaje del usuario, topes)", () => {
    expect(chatRequestSchema.safeParse({ messages: [{ role: "user", content: "hola" }] }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ messages: [{ role: "assistant", content: "hola" }] }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: [] }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: Array.from({ length: 41 }, () => ({ role: "user", content: "x" })) }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: [{ role: "system", content: "x" }] }).success).toBe(false);
  });
});

test.describe("Asistente: API sin permisos", () => {
  test.skip(({ isMobile }) => isMobile, "Pruebas HTTP: basta una vez.");

  const ENDPOINTS: Array<[string, "get" | "post", object | undefined]> = [
    ["/api/admin/asistente", "post", { messages: [{ role: "user", content: "hola" }] }],
    ["/api/admin/asistente/confirmar", "post", { id: "00000000-0000-4000-8000-000000000000", decision: "confirmar" }],
    ["/api/admin/asistente/historial", "get", undefined],
  ];

  test("sin sesión responde 401", async ({ request }) => {
    for (const [url, method, data] of ENDPOINTS) {
      const res = method === "get" ? await request.get(url) : await request.post(url, { data });
      expect(res.status(), url).toBe(401);
    }
  });

  test.describe("con sesión de cliente", () => {
    test.use({ storageState: AUTH.customer });
    test("responde 403", async ({ request }) => {
      for (const [url, method, data] of ENDPOINTS) {
        const res = method === "get" ? await request.get(url) : await request.post(url, { data });
        expect(res.status(), url).toBe(403);
      }
    });
  });
});

test.describe("Asistente en el panel", () => {
  test.use({ storageState: AUTH.admin });

  test.beforeEach(async ({ page }) => {
    await page.goto("/admin");
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("allister.asistente")).forEach((k) => localStorage.removeItem(k)));
    await page.reload();
  });

  test("la burbuja abre el panel y Esc lo cierra devolviendo el foco", async ({ page }) => {
    const bubble = page.getByRole("button", { name: "Abrir asistente" });
    await bubble.click();
    const panel = page.getByRole("dialog", { name: "Asistente" });
    await expect(panel).toBeVisible();
    await expect(page.getByLabel("Mensaje para el asistente")).toBeFocused();
    const box = await panel.boundingBox();
    const vw = page.viewportSize()?.width ?? 0;
    if (vw < 640) expect(Math.round(box?.width ?? 0)).toBe(vw); // pantalla completa en móvil
    else expect(box?.width ?? 0).toBeLessThanOrEqual(460);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(bubble).toBeFocused();
  });

  test("una pregunta de lectura recibe respuesta", async ({ page, isMobile, consoleGuard }) => {
    test.skip(!HAS_AI, "Falta DEEPSEEK_API_KEY.");
    test.skip(isMobile, "Una sola llamada al modelo por corrida.");
    test.setTimeout(120_000);
    await ask(page, consoleGuard, "¿Cuántos códigos de descuento hay en total? Responde en una frase.");
    await expect(page.locator(".asist-msg--assistant .asist-md").last()).toContainText(/\d/);
    await expect(page.locator(".asist-tools li", { hasText: "Ver descuentos" })).toBeVisible();
  });

  test("un cambio queda como propuesta y se cancela (nunca se confirma)", async ({ page, isMobile, consoleGuard }) => {
    test.skip(!HAS_AI, "Falta DEEPSEEK_API_KEY.");
    test.skip(isMobile, "Una sola llamada al modelo por corrida.");
    test.setTimeout(120_000);
    await ask(page, consoleGuard, "Propón cambiar la barra de anuncios a una sola frase: 'QA e2e, no confirmar'. No preguntes, crea la propuesta.");
    const card = page.locator(".asist-card").first();
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Confirmar" })).toBeVisible();
    await expect(card).toContainText("QA e2e, no confirmar");
    await card.getByRole("button", { name: "Cancelar" }).click();
    await expect(card.locator(".asist-card__state")).toHaveText("Cancelada");
    await expect(card.getByRole("button", { name: "Confirmar" })).toHaveCount(0);
  });
});
