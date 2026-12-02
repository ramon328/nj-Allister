import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { test, expect, cartDrawer, catalogCards, clearCart, gotoApp, type CardInfo } from "./helpers";
import { itemsSchema } from "@/features/orders/schemas";
import { resolveSelection } from "@/features/catalog/options";
import type { ProductOption } from "@/lib/supabase/database.types";

/**
 * Opciones de producto (Filtro Azul → "Aumento"). Base REAL: solo lectura; ningún pedido
 * queda creado (el RPC se llama con datos inválidos y la transacción se revierte).
 */
test.describe("Opciones de producto en la ficha", () => {
  let product: CardInfo;
  test.beforeAll(async ({ request }) => {
    const cards = await catalogCards(request, "?c=filtro-azul");
    const card = cards.find((c) => !c.soldOut);
    if (!card) throw new Error("No hay productos Filtro Azul con stock.");
    product = card;
  });
  test.beforeEach(async ({ page }) => {
    await gotoApp(page, `/lentes/${product.slug}`);
    await clearCart(page);
  });

  test("muestra cristales, chips de aumento con ayuda, instrucciones y Comprar ahora", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Características de los cristales" })).toBeVisible();
    await expect(page.getByText("Filtro de luz azul (Anti Blue Light)")).toBeVisible();
    const group = page.getByRole("group", { name: /Selecciona el aumento para lectura/ });
    await expect(group).toBeVisible();
    for (const v of ["Neutros", "+0.50", "+1.00", "+1.50", "+2.00", "+2.50", "+3.00"]) await expect(group.getByRole("radio", { name: new RegExp(`^${v.replace(/[+.]/g, "\\$&")}`) })).toHaveCount(1);
    const help = page.getByRole("button", { name: "¿Qué aumento elijo?" });
    await help.click();
    await expect(help).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText(/Neutros = sin aumento/)).toBeVisible();
    await expect(page.getByLabel(/Instrucciones especiales del pedido/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Comprar ahora" })).toBeVisible();
  });

  test("agregar sin elegir el aumento muestra un error y no agrega", async ({ page }) => {
    await page.getByRole("button", { name: "Agregar al carro" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /Elige el aumento/ })).toBeVisible();
    await expect(cartDrawer(page)).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("allister.cart.v1"))).toBeNull();
  });

  test("+1.50 e instrucciones llegan al carro, /carrito y el resumen del checkout", async ({ page }) => {
    await page.locator("label.chip--opt", { hasText: "+1.50" }).click();
    await expect(page.getByRole("radio", { name: /^\+1\.50/ })).toBeChecked();
    await page.getByLabel(/Instrucciones especiales del pedido/).fill("Prueba E2E: es para regalo");
    await page.getByRole("button", { name: "Agregar al carro" }).click();
    const drawer = cartDrawer(page);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("Aumento: +1.50")).toBeVisible();
    await expect(drawer.getByText("Instrucciones: Prueba E2E: es para regalo")).toBeVisible();
    await gotoApp(page, "/carrito");
    await expect(page.locator(".cartpage .line__meta", { hasText: "Aumento: +1.50" })).toBeVisible();
    await gotoApp(page, "/checkout");
    await expect(page.locator(".checkout__aside .summary__name", { hasText: "Aumento: +1.50" })).toBeVisible();
  });

  test("Comprar ahora agrega y va directo al checkout", async ({ page }) => {
    await page.locator("label.chip--opt", { hasText: "Neutros" }).click();
    await page.getByRole("button", { name: "Comprar ahora" }).click();
    await expect(page).toHaveURL(/\/checkout$/);
    await expect(page.locator(".checkout__aside .summary__name", { hasText: "Aumento: Neutros" })).toBeVisible();
  });
});

test.describe("Opciones — validación del servidor", () => {
  test.skip(({ isMobile }) => isMobile, "Sin navegador: basta una vez.");
  const defs: ProductOption[] = [{ name: "Aumento", required: true, values: [{ label: "Neutros", price_delta_clp: 0 }, { label: "+1.50", price_delta_clp: 2000 }] }];

  test("resolveSelection: obligatoria, valor inexistente y recargo", () => {
    expect(resolveSelection(defs, {})).toEqual({ ok: false, reason: "missing", option: "Aumento" });
    expect(resolveSelection(defs, { Aumento: "+9.00" })).toEqual({ ok: false, reason: "invalid", option: "Aumento" });
    expect(resolveSelection(defs, { Color: "Rojo", Aumento: "Neutros" })).toMatchObject({ ok: false, reason: "invalid" });
    expect(resolveSelection(defs, { Aumento: "+1.50" })).toEqual({ ok: true, delta: 2000, selected: [{ name: "Aumento", value: "+1.50" }] });
  });

  test("schema del checkout: opciones mal formadas o instrucciones largas se rechazan", () => {
    const base = { product_id: randomUUID(), quantity: 1, unit_price_clp: 9990 };
    expect(itemsSchema.safeParse([{ ...base, options: [{ name: "Aumento", value: "+1.50" }] }]).success).toBe(true);
    expect(itemsSchema.safeParse([{ ...base, options: [{ name: "Aumento", value: "" }] }]).success).toBe(false);
    expect(itemsSchema.safeParse([{ ...base, options: [{ name: "Aumento", value: "+1.00" }, { name: "Aumento", value: "+2.00" }] }]).success).toBe(false);
    expect(itemsSchema.safeParse([{ ...base, instructions: "x".repeat(301) }]).success).toBe(false);
    // La misma línea con distinto aumento no es duplicado.
    expect(itemsSchema.safeParse([{ ...base, options: [{ name: "Aumento", value: "+1.00" }] }, { ...base, options: [{ name: "Aumento", value: "+2.00" }] }]).success).toBe(true);
  });

  test("create_guest_order rechaza un aumento inexistente, uno faltante y un precio sin recargo", async ({ request }) => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    test.skip(!url || !key, "Sin credenciales de servicio.");
    const cards = await catalogCards(request, "?c=filtro-azul");
    const card = cards.find((c) => !c.soldOut);
    test.skip(!card, "Sin productos Filtro Azul con stock.");
    const db = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: p } = await db.from("products").select("id, price_clp").eq("slug", card!.slug).single();
    expect(p).toBeTruthy();
    const call = (item: Record<string, unknown>) =>
      db.rpc("create_guest_order", {
        p_items: [{ product_id: p!.id, quantity: 1, unit_price_clp: p!.price_clp, ...item }],
        p_contact: { name: "QA E2E", email: "qa.e2e.options@example.com", phone: "+56912345678" },
        p_address: { street: "x" },
        p_request_id: randomUUID(),
        p_terms_version: "e2e",
      });
    // Cada llamada falla dentro de la función: la transacción se revierte y no queda pedido.
    expect((await call({ options: [{ name: "Aumento", value: "+9.00" }] })).error?.message).toMatch(/invalid option/);
    expect((await call({ options: [] })).error?.message).toMatch(/missing option/);
    expect((await call({ options: [{ name: "Color", value: "Rojo" }] })).error?.message).toMatch(/invalid option/);
    expect((await call({ options: [{ name: "Aumento", value: "+1.50" }], unit_price_clp: p!.price_clp - 1 })).error?.message).toMatch(/price changed/);
    const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("guest_email", "qa.e2e.options@example.com");
    expect(count).toBe(0);
  });
});
