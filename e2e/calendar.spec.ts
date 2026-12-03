import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";
import { test, expect, AUTH } from "./helpers";
import { addDays, utcToLocal, zonedParts } from "@/features/calendar/shared";

/**
 * Calendario (Marketing → Calendario) en la base REAL. Crea UN borrador de prueba (texto con "QA-E2E-CAL")
 * con una foto mínima, lo mueve arrastrándolo a otro día y al final lo borra con sus archivos.
 * Nunca publica en Instagram: solo borradores, y el cron se prueba sin secreto (401).
 */
const MARK = "QA-E2E-CAL";

function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function cleanup(): Promise<number> {
  const c = db();
  if (!c) return 0;
  const { data: rows } = await c.from("scheduled_posts").select("id").like("caption", `%${MARK}%`);
  let left = 0;
  for (const r of rows ?? []) {
    const folder = `scheduled/${r.id}`;
    const { data } = await c.storage.from("social").list(folder, { limit: 100 });
    if (data?.length) await c.storage.from("social").remove(data.map((o) => `${folder}/${o.name}`));
    await c.from("scheduled_posts").delete().eq("id", r.id);
    left += (await c.storage.from("social").list(folder, { limit: 100 })).data?.length ?? 0;
  }
  return left;
}

test.describe("Calendario · panel", () => {
  test.use({ storageState: AUTH.admin });

  test("mes y semana se ven, con el ítem en el menú", async ({ page, isMobile }) => {
    await page.goto("/admin/canales/calendario");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Calendario");
    await expect(page.getByTestId("cal-month")).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveCount(7);
    if (!isMobile) await expect(page.getByRole("link", { name: "Calendario" }).first()).toBeVisible();
    // Sin Instagram conectado se explica; conectado, se dice dónde publica.
    await expect(page.getByText(/Conecta Instagram para publicar automáticamente|Publicando en @/)).toBeVisible();
    await page.getByRole("link", { name: "Semana" }).click();
    await expect(page.getByTestId("cal-week")).toBeVisible();
    await page.getByRole("link", { name: "Lista" }).click();
    await expect(page.getByTestId("cal-list")).toBeVisible();
  });

  test("crear borrador con foto → arrastrar a otro día → se borra todo", async ({ page, isMobile }) => {
    test.skip(isMobile, "Arrastrar es de escritorio; en móvil se cambia la fecha en el editor.");
    const c = db();
    test.skip(!c, "Sin credenciales de servicio para limpiar.");
    test.setTimeout(120_000);
    await cleanup();
    const day = addDays(zonedParts(new Date()).date, 3);
    const png = await sharp({ create: { width: 40, height: 50, channels: 3, background: "#b8874a" } }).png().toBuffer();
    try {
      await page.goto(`/admin/canales/calendario?vista=mes&fecha=${day}`);
      await page.getByTestId("cal-new").click();
      const sheet = page.getByTestId("cal-composer");
      await expect(sheet).toBeVisible();
      await sheet.getByTestId("cal-file").setInputFiles({ name: "qa.png", mimeType: "image/png", buffer: png });
      await expect(sheet.getByText("Foto 1")).toBeVisible({ timeout: 30_000 });
      await sheet.getByTestId("cal-caption").fill(`${MARK} prueba automática 😎`);
      await sheet.getByTestId("cal-date").fill(day);
      await sheet.getByTestId("cal-time").fill("10:30");
      await expect(sheet.getByText(/\d+ \/ 2\.200/)).toBeVisible();
      await sheet.getByTestId("cal-save-draft").click();
      await expect(sheet).toBeHidden({ timeout: 30_000 });

      const { data: row } = await c!.from("scheduled_posts").select("*").like("caption", `%${MARK}%`).single();
      expect(row).toBeTruthy();
      expect(row!.status).toBe("draft");
      expect(row!.media).toHaveLength(1);
      expect(row!.thumb_path).toMatch(/thumb\.webp$/);
      expect(utcToLocal(row!.scheduled_at)).toEqual({ date: day, time: "10:30" });

      // Arrastrar al día siguiente: conserva la hora.
      const chip = page.locator(`[data-testid="cal-chip"][data-post="${row!.id}"]`);
      await expect(chip).toBeVisible();
      const target = addDays(day, 1);
      await chip.dragTo(page.locator(`[data-date="${target}"]`));
      await expect(page.locator(`[data-date="${target}"] [data-post="${row!.id}"]`)).toBeVisible();
      await expect.poll(async () => utcToLocal((await c!.from("scheduled_posts").select("scheduled_at").eq("id", row!.id).single()).data?.scheduled_at)).toEqual({ date: target, time: "10:30" });

      // Abrir y eliminar desde el editor.
      await chip.click();
      await sheet.getByText("Más", { exact: true }).click();
      await sheet.getByRole("menuitem", { name: "Eliminar" }).click();
      await page.getByRole("dialog", { name: "¿Eliminar este post?" }).getByRole("button", { name: "Eliminar" }).click();
      await expect(chip).toBeHidden({ timeout: 20_000 });
      const { data: gone } = await c!.from("scheduled_posts").select("id").eq("id", row!.id);
      expect(gone).toEqual([]);
      expect((await c!.storage.from("social").list(`scheduled/${row!.id}`)).data ?? []).toEqual([]);
    } finally {
      expect(await cleanup(), "no deben quedar archivos de prueba").toBe(0);
    }
  });
});

test.describe("Calendario · seguridad", () => {
  test.use({ storageState: AUTH.customer });
  test.skip(({ isMobile }) => isMobile, "Basta una vez en escritorio.");

  test("un cliente no entra al calendario", async ({ page }) => {
    await page.goto("/admin/canales/calendario");
    await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
  });

  test("anon no lee posts ni toma posts; el cron exige secreto", async ({ request }) => {
    const cron = await request.get("/api/cron/publicar-posts");
    expect(cron.status()).toBe(401);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    test.skip(!url || !anon, "Sin claves públicas.");
    const headers = { apikey: anon!, Authorization: `Bearer ${anon}`, "Content-Type": "application/json" };
    const rows = await request.get(`${url}/rest/v1/scheduled_posts?select=id&limit=1`, { headers });
    if (rows.ok()) expect(await rows.json()).toEqual([]);
    const claim = await request.post(`${url}/rest/v1/rpc/claim_scheduled_posts`, { headers, data: { p_limit: 1 } });
    expect(claim.ok(), "claim_scheduled_posts no es ejecutable por anon").toBe(false);
  });
});
