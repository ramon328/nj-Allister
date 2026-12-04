import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { test as base, expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";

/* ---------------------------------------------------------------------------
   Configuración compartida de la suite E2E (base de datos REAL de producción).
   - Solo lectura por defecto.
   - E2E_ALLOW_ORDERS=1 habilita las pruebas que crean pedidos; siempre se cancelan.
   ------------------------------------------------------------------------- */

export const AUTH = {
  customer: "e2e/.auth/customer.json",
  admin: "e2e/.auth/admin.json",
} as const;

export const ORDERS_ENABLED = process.env.E2E_ALLOW_ORDERS === "1";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Falta la variable ${name} (defínela en .env.local o en el entorno).`);
  return v;
}

export const customer = () => ({ email: env("E2E_CUSTOMER_EMAIL"), password: env("E2E_CUSTOMER_PASSWORD") });
export const admin = () => ({ email: env("E2E_ADMIN_EMAIL"), password: env("E2E_ADMIN_PASSWORD") });

/** Errores conocidos y ajenos a la app: fotos antiguas del CDN de Shopify que ya no existen. */
const IGNORED_CONSOLE: RegExp[] = [/cdn\.shopify\.com/];

type ConsoleGuard = { ignore: (re: RegExp) => void; errors: string[] };

/**
 * `test` con un guardián automático: cualquier excepción no capturada (pageerror) o
 * console.error de la propia app hace fallar la prueba. Se ignoran los 404 de imágenes
 * de cdn.shopify.com y lo que ocurra fuera del sitio (p. ej. la pasarela de Flow).
 */
export const test = base.extend<{ consoleGuard: ConsoleGuard }>({
  consoleGuard: [
    async ({ page, baseURL }, use) => {
      const origin = new URL(baseURL ?? "http://localhost:3005").origin;
      const ignored = [...IGNORED_CONSOLE];
      const errors: string[] = [];
      const onSite = () => page.url().startsWith(origin) || page.url() === "about:blank";
      page.on("pageerror", (e) => {
        if (onSite()) errors.push(`pageerror: ${e.message}`);
      });
      page.on("console", (msg) => {
        if (msg.type() !== "error" || !onSite()) return;
        const where = decodeURIComponent(msg.location().url ?? "");
        const text = `${msg.text()} @ ${where}`;
        if (where && !where.startsWith(origin)) return;
        if (ignored.some((re) => re.test(text))) return;
        errors.push(`console.error: ${text}`);
      });
      const guard: ConsoleGuard = { ignore: (re) => ignored.push(re), errors };
      await use(guard);
      expect(errors, "La página no debe tener errores de JavaScript").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/* ----------------------------- Navegación ----------------------------- */

/**
 * Espera a que React hidrate: el menú de usuario sale de `aria-busy` cuando
 * AccountProvider ya respondió (/api/cuenta/resumen), o sea, los handlers están listos.
 */
export async function waitForApp(page: Page) {
  await expect(page.locator("button.umenu__btn")).toBeVisible();
  await expect(page.locator("button.umenu__btn[aria-busy]")).toHaveCount(0, { timeout: 20_000 });
}

export async function gotoApp(page: Page, url: string) {
  const res = await page.goto(url);
  await waitForApp(page);
  return res;
}

export const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) < 900;

/* ------------------------------- Panel ------------------------------- */

/** Menú lateral del panel. En móvil vive en un cajón: se abre primero con "Abrir menú". */
export async function adminNav(page: Page): Promise<Locator> {
  if (isMobile(page)) {
    await page.getByRole("button", { name: "Abrir menú" }).click();
  }
  const nav = page.getByRole("navigation", { name: "Administración" });
  await expect(nav).toBeVisible();
  return nav;
}

/* ------------------------------ Catálogo ------------------------------ */

export const parseCLP = (s: string) => Number(s.replace(/[^\d]/g, ""));

export type CardInfo = { slug: string; name: string; price: number; soldOut: boolean };

/** Fichas (`/lentes/...`) que muestra una página del catálogo, leídas del HTML del servidor. */
export async function catalogCards(request: APIRequestContext, query = ""): Promise<CardInfo[]> {
  const res = await request.get(`/coleccion${query}`);
  expect(res.ok()).toBeTruthy();
  const html = await res.text();
  const out: CardInfo[] = [];
  for (const chunk of html.split('<div class="pcard-wrap">').slice(1)) {
    const slug = chunk.match(/href="\/lentes\/([^"]+)"/)?.[1];
    const name = chunk.match(/<h3 class="pcard__name">([^<]+)<\/h3>/)?.[1];
    const price = chunk.match(/<p class="pcard__price"><span>([^<]+)<\/span>/)?.[1];
    if (!slug || !name || !price) continue;
    out.push({ slug, name: decodeHtml(name), price: parseCLP(price), soldOut: />Agotado</.test(chunk.split('class="pcard__body"')[0]) });
  }
  return out;
}

const decodeHtml = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/** El producto disponible más barato (menor precio primero, saltando agotados). */
export async function cheapestInStock(request: APIRequestContext): Promise<CardInfo> {
  const cards = await catalogCards(request, "?orden=precio-asc");
  const card = cards.find((c) => !c.soldOut);
  if (!card) throw new Error("No hay productos con stock en la primera página del catálogo.");
  return card;
}

/** Un producto con galería (2+ fotos) y otros colores, para las pruebas de ficha. */
export async function productWithGalleryAndColors(request: APIRequestContext): Promise<string> {
  const cards = await catalogCards(request);
  for (const c of cards.slice(0, 12)) {
    const html = await (await request.get(`/lentes/${c.slug}`)).text();
    const thumbs = (html.match(/aria-label="Ver foto \d+"/g) ?? []).length;
    const colors = (html.match(/aria-label="Color /g) ?? []).length;
    if (thumbs >= 2 && colors >= 1 && !c.soldOut) return c.slug;
  }
  throw new Error("No se encontró un producto con galería y colores.");
}

/* ------------------------------- Carrito ------------------------------ */

export const cartButton = (page: Page) => page.getByRole("button", { name: /^Carro de compras/ });
export const cartDrawer = (page: Page) => page.getByRole("dialog", { name: "Tu carro" });

/**
 * Abre el carro desde el header. El header se esconde al bajar (más de 500 px), así que
 * primero se vuelve arriba, como haría una persona.
 */
export async function openCart(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await cartButton(page).click();
  await expect(cartDrawer(page)).toBeVisible();
}

export async function clearCart(page: Page) {
  await page.evaluate(() => localStorage.removeItem("allister.cart.v1"));
}

/** Agrega 1 unidad desde la ficha y espera el panel del carro abierto. */
export async function addToCartFromProduct(page: Page, slug: string) {
  await gotoApp(page, `/lentes/${slug}`);
  // Productos con opciones obligatorias (p. ej. Filtro Azul → Aumento): se elige la primera.
  const opts = page.locator("fieldset.buy__opt");
  for (let i = 0; i < (await opts.count()); i++) await opts.nth(i).locator("label.chip--opt").first().click();
  await page.getByRole("button", { name: "Agregar al carro" }).click();
  await expect(cartDrawer(page)).toBeVisible();
}

/* ------------------------------- Cuenta ------------------------------- */

export const userMenuButton = (page: Page) => page.getByRole("button", { name: /^(Tu cuenta|Cuenta: entrar)/ });

export async function openUserMenu(page: Page): Promise<Locator> {
  await userMenuButton(page).click();
  const panel = page.locator(".umenu__panel.is-open");
  await expect(panel).toBeVisible();
  return panel;
}

/** Formulario "Entrar" de /cuenta. */
export async function loginViaForm(page: Page, email: string, password: string, url = "/cuenta?modo=entrar") {
  await gotoApp(page, url);
  const form = page.locator("form").filter({ has: page.getByLabel("Contraseña") });
  await form.getByLabel("Correo").fill(email);
  await form.getByLabel("Contraseña").fill(password);
  await form.getByRole("button", { name: "Entrar" }).click();
}

/* ------------------------------- Pedidos ------------------------------ */

export type CreatedOrder = { id: string; token: string; number?: number };

/** Lee id y token de la URL /pedido/<id>?k=<token>. */
export function orderFromUrl(url: string): CreatedOrder {
  const u = new URL(url);
  const id = u.pathname.split("/").pop() ?? "";
  const token = u.searchParams.get("k") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[a-f0-9]{48}$/.test(token)) throw new Error(`URL de pedido inesperada: ${url}`);
  return { id, token };
}

/**
 * Cancela un pedido de la suite con el botón del comprador y verifica el estado.
 * Idempotente: si ya está cancelado no hace nada.
 */
export async function cancelOrder(page: Page, order: CreatedOrder) {
  await page.goto(`/pedido/${order.id}?k=${order.token}`);
  const badge = page.locator(".order__head .tag");
  await expect(badge).toBeVisible();
  if ((await badge.textContent())?.includes("Cancelado")) return;
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(page.locator(".order__head .tag")).toHaveText("Cancelado", { timeout: 20_000 });
}

/* ---------------------------- Responsive ----------------------------- */

export async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(scroll, `scrollWidth (${scroll}) no debe superar innerWidth (${inner})`).toBeLessThanOrEqual(inner);
}

/* ------------------------------ Checkout ------------------------------ */

export type CheckoutData = {
  name: string;
  phone: string;
  email: string;
  street: string;
  number: string;
  apartment?: string;
  comuna: string;
  city: string;
  /** Código postal a escribir; "" lo deja vacío (borra el propuesto). undefined = deja el propuesto. */
  postal?: string;
  notes?: string;
};

export async function fillCheckout(page: Page, d: CheckoutData) {
  const form = page.locator("form.checkout");
  await form.getByLabel("Nombre y apellido").fill(d.name);
  await form.getByLabel("Teléfono").fill(d.phone);
  await form.getByLabel("Correo").fill(d.email);
  await form.getByLabel("Calle").fill(d.street);
  await form.getByLabel("Número", { exact: true }).fill(d.number);
  await form.getByLabel("Depto / casa / oficina").fill(d.apartment ?? "");
  await form.getByLabel("Comuna").fill(d.comuna);
  await form.getByLabel("Ciudad").fill(d.city);
  if (d.postal !== undefined) await form.getByLabel("Código postal").fill(d.postal);
  if (d.notes !== undefined) await form.getByLabel("Indicaciones para la entrega").fill(d.notes);
  const terms = form.getByRole("checkbox", { name: /Acepto los términos/ });
  if (!(await terms.isChecked())) await terms.check();
}

export const submitCheckout = (page: Page) => page.getByRole("button", { name: "Confirmar pedido" }).click();

/* ------------------------------ Sesiones ------------------------------ */

/** ¿La sesión guardada en `file` sigue viva para `email`? (consulta /api/cuenta/resumen con esas cookies) */
export async function storedSessionValid(browser: Browser, file: string, email: string, baseURL: string): Promise<boolean> {
  if (!existsSync(file)) return false;
  const ctx = await browser.newContext({ storageState: file, baseURL });
  try {
    const res = await ctx.request.get("/api/cuenta/resumen");
    const body = (await res.json()) as { user: { email: string } | null };
    return body.user?.email.toLowerCase() === email.toLowerCase();
  } finally {
    await ctx.close();
  }
}

/** Entra con el formulario de /cuenta en un contexto nuevo y guarda la sesión en `file`. */
export async function saveSession(browser: Browser, file: string, creds: { email: string; password: string }, baseURL: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  const ctx = await browser.newContext({ baseURL, reducedMotion: "reduce" });
  try {
    const page = await ctx.newPage();
    await loginViaForm(page, creds.email, creds.password);
    await expect(page).toHaveURL(/\/cuenta$/);
    await expect(page.getByRole("button", { name: /^Tu cuenta/ })).toBeVisible();
    await ctx.storageState({ path: file });
  } finally {
    await ctx.close();
  }
}
