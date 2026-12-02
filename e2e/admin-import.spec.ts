import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { test, expect, AUTH } from "./helpers";

/**
 * Importador de productos (/admin/productos/importar). Base REAL: solo se usan los productos
 * ficticios QA-IMP-1 y QA-IMP-2 (ocultos) y se borran al final con sus fotos y su auditoría.
 */
const SKUS = ["QA-IMP-1", "QA-IMP-2"];
const CSV = ["Nombre,SKU,Color,Tipo,Precio,Stock", "QA Import 1,QA-IMP-1,Negro,Sol,$19.990,3", "QA Import 2,QA-IMP-2,Carey,Lectura,24990,0"].join("\n");

function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function cleanup() {
  const c = db();
  if (!c) return;
  const { data: rows } = await c.from("products").select("id, sku").in("sku", SKUS);
  for (const sku of SKUS) {
    const { data: files } = await c.storage.from("productos").list(sku, { limit: 100 });
    if (files?.length) await c.storage.from("productos").remove(files.map((f) => `${sku}/${f.name}`));
  }
  if (rows?.length) await c.from("products").delete().in("id", rows.map((r) => r.id));
  await c.from("admin_audit_log").delete().eq("tool", "importar_productos").like("summary", "Importación:%").contains("args", { rows: [{ sku: "QA-IMP-1" }] });
}

test.describe("Importar productos", () => {
  test.use({ storageState: AUTH.admin });
  test.skip(({ isMobile }) => isMobile, "Basta una vez en escritorio.");

  test("CSV → vista previa con filas → cancelar no crea nada", async ({ page }) => {
    await page.goto("/admin/productos");
    await page.getByRole("link", { name: "Importar productos" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Importar productos");
    await page.getByTestId("import-input").setInputFiles({ name: "qa.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await page.getByRole("button", { name: "Leer productos" }).click();
    const rows = page.getByTestId("import-row");
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(rows.first().getByLabel("Nombre")).toHaveValue("QA Import 1");
    await expect(rows.first().getByLabel("Precio", { exact: true })).toHaveValue("19990");
    await expect(rows.first().getByText("Nuevo")).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("button", { name: "Leer productos" })).toBeVisible();
    const c = db();
    if (c) expect((await c.from("products").select("id").in("sku", SKUS)).data ?? []).toHaveLength(0);
  });

  test("aprobar crea los productos ocultos con foto; luego se limpian", async ({ page }) => {
    const c = db();
    test.skip(!c, "Sin credenciales de servicio para limpiar.");
    await cleanup();
    try {
      const jpg = await sharp({ create: { width: 240, height: 160, channels: 3, background: "#7a5c3a" } }).jpeg().toBuffer();
      await page.goto("/admin/productos/importar");
      await page.getByTestId("import-input").setInputFiles([
        { name: "qa.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) },
        { name: "QA-IMP-1.jpg", mimeType: "image/jpeg", buffer: jpg },
      ]);
      await page.getByRole("button", { name: "Leer productos" }).click();
      const rows = page.getByTestId("import-row");
      await expect(rows).toHaveCount(2, { timeout: 30_000 });
      // La foto se emparejó por SKU (no crea una fila extra) y la fila 1 quedaría visible: se ocultan todas.
      await expect(rows.first().locator("img")).toHaveCount(1);
      await expect(rows.first().getByLabel("Visible en la tienda")).toBeChecked();
      await page.getByRole("button", { name: "Ocultar" }).click();
      await expect(rows.first().getByLabel("Visible en la tienda")).not.toBeChecked();
      await expect.poll(() => rows.first().locator("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
      await page.screenshot({ path: "shots/admin-import-preview.png", fullPage: true });
      await page.getByRole("button", { name: /Aprobar y subir 2 productos/ }).click();
      const summary = page.getByTestId("import-summary");
      await expect(summary).toBeVisible({ timeout: 45_000 });
      await expect(summary).toContainText("2 creados");
      await expect(summary.getByRole("link", { name: "QA Import 1" })).toBeVisible();

      const { data } = await c!.from("products").select("sku, active, price_clp, stock, kind, image_url").in("sku", SKUS).order("sku");
      expect(data).toHaveLength(2);
      expect(data![0]).toMatchObject({ sku: "QA-IMP-1", active: false, price_clp: 19990, stock: 3, kind: "sol" });
      expect(data![0]!.image_url).toMatch(/\/productos\/QA-IMP-1\/.+\.webp$/);
      expect(data![1]).toMatchObject({ sku: "QA-IMP-2", active: false, price_clp: 24990, stock: 0, kind: "lectura", image_url: null });
      const { count } = await c!.from("admin_audit_log").select("id", { count: "exact", head: true }).eq("tool", "importar_productos").eq("source", "panel").contains("args", { rows: [{ sku: "QA-IMP-1" }] });
      expect(count).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
    const { data: left } = await c!.from("products").select("id").in("sku", SKUS);
    expect(left ?? []).toHaveLength(0);
  });
});
