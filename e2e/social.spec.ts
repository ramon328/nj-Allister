import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { test, expect, AUTH } from "./helpers";

/**
 * Contenido social (Marketing → Contenido social) en la base REAL. Se crea UNA publicación de prueba
 * (enlace con "QA-E2E-SOCIAL"), se vincula a un producto, se ve en la ficha y en la vista previa de la
 * portada, y al final se borra con sus archivos del bucket `social`. Nunca toca Meta.
 */
const MARK = "QA-E2E-SOCIAL";
const PERMALINK = `https://www.instagram.com/reel/${MARK}/`;

function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Borra las publicaciones de prueba y todo lo que subieron. Devuelve cuántos archivos quedaron. */
async function cleanup(): Promise<number> {
  const c = db();
  if (!c) return 0;
  const { data: rows } = await c.from("social_posts").select("id, video_path, poster_path, image_paths").like("permalink", `%${MARK}%`);
  const folders = new Set<string>();
  for (const r of rows ?? []) for (const p of [r.video_path, r.poster_path, ...((r.image_paths as string[]) ?? [])]) if (p) folders.add(p.split("/").slice(0, -1).join("/"));
  for (const f of folders) {
    const { data } = await c.storage.from("social").list(f, { limit: 100 });
    if (data?.length) await c.storage.from("social").remove(data.map((o) => `${f}/${o.name}`));
  }
  if (rows?.length) await c.from("social_posts").delete().in("id", rows.map((r) => r.id));
  let left = 0;
  for (const f of folders) left += (await c.storage.from("social").list(f, { limit: 100 })).data?.length ?? 0;
  return left;
}

/** Video WebM de 1 s (VP9: Chromium de Playwright no trae H.264). null si no hay ffmpeg. */
function tinyVideo(): Buffer | null {
  try {
    const dir = mkdtempSync(path.join(tmpdir(), "qa-social-"));
    const out = path.join(dir, "qa.webm");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x7a5c3a:s=180x320:d=1", "-c:v", "libvpx-vp9", "-b:v", "50k", "-pix_fmt", "yuv420p", out]);
    return readFileSync(out);
  } catch {
    return null;
  }
}

test.describe("Contenido social · panel", () => {
  test.use({ storageState: AUTH.admin });
  test.skip(({ isMobile }) => isMobile, "Basta una vez en escritorio.");

  test("la página carga, está en el menú y explica el modo manual", async ({ page }) => {
    await page.goto("/admin/canales/social");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Contenido social");
    await expect(page.getByRole("link", { name: "Contenido social" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Sincronizar con Meta/ })).toBeVisible();
    await expect(page.getByTestId("social-add")).toBeVisible();
  });

  test("agregar manual + vincular producto → ficha y vista previa de portada; luego se borra todo", async ({ page }) => {
    const c = db();
    test.skip(!c, "Sin credenciales de servicio para limpiar.");
    const video = tinyVideo();
    test.skip(!video, "Sin ffmpeg para generar el video de prueba.");
    test.setTimeout(150_000);
    await cleanup();
    const { data: prod } = await c!.from("products").select("id, slug, sku, name").eq("active", true).gt("stock", 0).order("created_at").limit(1).single();
    expect(prod, "hace falta un producto activo con stock").toBeTruthy();
    try {
      // 1) Subida manual.
      await page.goto("/admin/canales/social");
      await page.getByTestId("social-add").click();
      const add = page.getByTestId("social-new");
      await add.getByTestId("social-file").setInputFiles({ name: "qa-reel.webm", mimeType: "video/webm", buffer: video! });
      await add.getByPlaceholder("https://www.instagram.com/reel/…").fill(`${PERMALINK}?igsh=abc`);
      await add.getByLabel(/Texto del post/).fill(`QA ${prod!.name}`);
      await add.getByLabel(/Vistas/).fill("1200000");
      await add.getByRole("button", { name: "Subir y guardar" }).click();

      // 2) Se abre el editor: vincular el producto y publicarla.
      const ed = page.getByTestId("social-editor");
      await expect(ed).toBeVisible({ timeout: 60_000 });
      const { data: row } = await c!.from("social_posts").select("id, visible, permalink, video_path, poster_path, metrics").like("permalink", `%${MARK}%`).single();
      expect(row?.visible).toBe(false);
      expect(row?.permalink).toBe(PERMALINK);
      expect(row?.video_path).toMatch(/^manual\/[0-9a-f-]{36}\/video\.webm$/);
      expect(row?.poster_path).toMatch(/poster\.webp$/);
      expect((row?.metrics as { views?: number }).views).toBe(1_200_000);

      await ed.getByTestId("social-product-search").fill(prod!.sku);
      await ed.getByRole("list", { name: "Resultados" }).getByRole("button", { name: new RegExp(prod!.sku) }).first().click();
      await expect(ed.getByRole("radio", { name: "Principal" })).toBeChecked();
      await ed.getByTestId("social-visible").check();
      await ed.getByRole("button", { name: "Guardar" }).click();
      await expect(ed).toBeHidden({ timeout: 20_000 });
      await expect.poll(async () => (await c!.from("social_posts").select("visible").eq("id", row!.id).single()).data?.visible).toBe(true);
      await expect(page.locator(`[data-post="${row!.id}"]`).getByText("En la tienda")).toBeVisible();

      // 3) Ficha del producto: "Visto en Instagram" con el enlace al reel.
      await page.goto(`/lentes/${prod!.slug}`);
      const block = page.getByTestId("product-reel");
      await expect(block).toBeVisible();
      await expect(block.getByRole("heading", { name: "Visto en Instagram" })).toBeVisible();
      await expect(block).toContainText("1,2 M vistas");
      await expect(block.getByRole("link", { name: "Ver en Instagram" })).toHaveAttribute("href", PERMALINK);
      await expect(block.getByRole("link", { name: "Ver en Instagram" })).toHaveAttribute("rel", /noopener/);
      await block.getByRole("button", { name: "Ver el reel" }).click();
      const modal = page.locator(`dialog[aria-labelledby^="reel-"]`);
      await expect(modal).toBeVisible();
      await expect(modal.getByText(prod!.name.trim()).first()).toBeVisible();
      // Comprar desde el reel: directo si no tiene opciones; si las tiene, lleva a la ficha.
      const cta = modal.locator("[data-reel-cta]").first();
      if ((await cta.getAttribute("data-reel-cta")) === "add") {
        await cta.click();
        // Se cierra el reel y queda a la vista el carro con el producto.
        await expect(modal).toBeHidden();
        await expect(page.getByRole("dialog", { name: /carro/i }).getByText(prod!.name.trim()).first()).toBeVisible();
      } else {
        await expect(cta).toHaveAttribute("href", `/lentes/${prod!.slug}`);
        await page.keyboard.press("Escape");
        await expect(modal).toBeHidden();
      }

      // 4) Portada en vista previa de borradores: la sección de reels (borrador) muestra el reel.
      await page.goto("/api/admin/contenido/vista-previa?ruta=/");
      const section = page.getByTestId("social-reels");
      await expect(section).toBeVisible();
      await expect(section.locator(`[data-reel="${row!.id}"]`)).toBeVisible();
      await page.goto("/api/admin/contenido/vista-previa?salir=1");
    } finally {
      expect(await cleanup(), "no deben quedar archivos de prueba en el bucket").toBe(0);
      const left = await c!.from("social_posts").select("id").like("permalink", `%${MARK}%`);
      expect(left.data ?? []).toHaveLength(0);
    }
  });
});

test.describe("Contenido social · cliente", () => {
  test.use({ storageState: AUTH.customer });
  test.skip(({ isMobile }) => isMobile, "Basta una vez en escritorio.");

  test("un cliente no entra al panel de contenido social", async ({ page }) => {
    await page.goto("/admin/canales/social");
    await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
  });

  test("anon no lee contadores ni publicaciones ocultas", async ({ request }) => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    test.skip(!url || !anon, "Sin claves públicas.");
    const headers = { apikey: anon!, Authorization: `Bearer ${anon}` };
    const counters = await request.get(`${url}/rest/v1/social_posts?select=clicks,add_to_cart&limit=1`, { headers });
    expect(counters.ok(), "clicks/add_to_cart no son legibles por anon").toBe(false);
    const hidden = await request.get(`${url}/rest/v1/social_posts?select=id&visible=eq.false&limit=1`, { headers });
    expect(hidden.ok()).toBe(true);
    expect(await hidden.json()).toEqual([]);
    const track = await request.post("/api/social/track", { data: { post: "00000000-0000-0000-0000-000000000000", kind: "click" } });
    expect(track.status()).toBe(204);
  });
});
