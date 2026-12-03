import { readFileSync } from "node:fs";
import pg from "pg";
import { test, expect, AUTH, env, gotoApp, isMobile } from "./helpers";

/** Conexión directa a la BD (solo para simular otro admin y limpiar el historial de pruebas). */
async function dbClient() {
  const ca = readFileSync("supabase/prod-ca-2021.crt", "utf8");
  const c = new pg.Client({ connectionString: env("DATABASE_URL").replace(/[?&]sslmode=[^&]*/, ""), ssl: { ca, rejectUnauthorized: true } });
  await c.connect();
  return c;
}

/**
 * CMS "Contenido del sitio" (/admin/contenido). Base REAL compartida con producción:
 * - La portada se compara contra lo publicado en la BD (solo lectura).
 * - El admin edita un BORRADOR en el editor visual, lo ve en la vista previa y lo DESCARTA.
 *   Publicar solo con E2E_ALLOW_PUBLISH=1: cambio reversible que se revierte y limpia su historial.
 * - La pregunta de prueba se crea OCULTA y se elimina al final.
 */

const rest = (path: string, token?: string) =>
  fetch(`${env("NEXT_PUBLIC_SUPABASE_URL")}/rest/v1/${path}`, {
    headers: { apikey: env("NEXT_PUBLIC_SUPABASE_ANON_KEY"), Authorization: `Bearer ${token ?? env("NEXT_PUBLIC_SUPABASE_ANON_KEY")}` },
  });

type LiveSection = { id: string; type: string; position: number; data: Record<string, unknown> };

/** Marcador en el HTML de cada tipo de sección (los mismos componentes de siempre). */
const MARKER: Record<string, (s: LiveSection) => string> = {
  hero: () => "section#hero",
  category_tiles: () => "section#colecciones",
  product_row: (s) => `section#${(s.data.anchor as string) || `fila-${s.id.slice(0, 8)}`}`,
  banner: (s) => `section[aria-labelledby="banner-${s.id.slice(0, 8)}-title"]`,
  benefits: () => "section.benefits",
  editorial: () => "section#blog",
  faq: () => "section#preguntas",
  instagram: () => "section#lookbook",
  text: (s) => `section[aria-labelledby="texto-${s.id.slice(0, 8)}-title"]`,
};

/** Token del cliente desde la cookie de Supabase guardada por auth.setup. */
function customerToken(): string | null {
  try {
    const state = JSON.parse(readFileSync(AUTH.customer, "utf8")) as { cookies: Array<{ name: string; value: string }> };
    const raw = state.cookies.filter((c) => /-auth-token(\.\d+)?$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name)).map((c) => c.value).join("");
    const json = JSON.parse(Buffer.from(raw.replace(/^base64-/, ""), "base64").toString("utf8")) as { access_token?: string };
    return json.access_token ?? null;
  } catch {
    return null;
  }
}

test.describe("CMS: sitio público", () => {
  test("la portada pinta las secciones publicadas, en el orden de la BD", async ({ page }) => {
    const res = await rest("site_sections_live?select=id,type,position,data&page=eq.home&order=position,id");
    expect(res.ok).toBeTruthy();
    const live = (await res.json()) as LiveSection[];
    expect(live.length).toBeGreaterThan(0);

    await gotoApp(page, "/");
    const tops: number[] = [];
    for (const s of live) {
      const sel = MARKER[s.type]?.(s);
      expect(sel, `tipo desconocido ${s.type}`).toBeTruthy();
      const loc = page.locator(sel!);
      // Filas de productos sin stock/fotos y FAQ sin preguntas no se pintan: se omiten del orden.
      if ((s.type === "product_row" || s.type === "faq") && (await loc.count()) === 0) continue;
      await expect(loc.first(), `sección ${s.type} (${s.id})`).toBeAttached();
      tops.push(await loc.first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY));
    }
    expect([...tops].sort((a, b) => a - b), "orden de las secciones").toEqual(tops);
  });

  test("menú, footer y contacto vienen del CMS", async ({ page }) => {
    const [menus, settings] = await Promise.all([
      rest("site_menus_live?select=key,items").then((r) => r.json() as Promise<Array<{ key: string; items: Array<{ label: string; href: string }> }>>),
      rest("site_settings?select=contact,socials&id=eq.1").then((r) => r.json() as Promise<Array<{ contact: { email: string; whatsapp: string }; socials: { instagram: string } }>>),
    ]);
    const header = menus.find((m) => m.key === "header")!;
    const contact = settings[0].contact;
    await gotoApp(page, "/");
    if (!isMobile(page)) {
      const nav = page.getByRole("navigation", { name: "Principal" });
      await expect(nav.getByRole("link")).toHaveText(header.items.map((i) => i.label));
    }
    const footer = page.getByRole("contentinfo");
    await expect(footer.getByRole("link", { name: contact.email })).toHaveAttribute("href", `mailto:${contact.email}`);
    await expect(footer.locator(`a[href="https://wa.me/${contact.whatsapp}"]`).first()).toBeAttached();

    await gotoApp(page, "/contacto");
    await expect(page.locator(".contact").getByText(contact.email)).toBeVisible();
    await expect(page.locator(`.contact a[href="https://wa.me/${contact.whatsapp}"]`)).toBeVisible();
  });
});

test.describe("CMS: permisos", () => {
  test("el público no lee borradores ni escribe", async () => {
    expect((await rest("site_sections?select=id&limit=1")).ok, "tabla base cerrada a anon").toBe(false);
    const live = await rest("site_sections_live?select=draft&limit=1");
    expect(live.ok, "la vista pública no expone draft").toBe(false);
    const write = await fetch(`${env("NEXT_PUBLIC_SUPABASE_URL")}/rest/v1/site_faqs`, {
      method: "POST",
      headers: { apikey: env("NEXT_PUBLIC_SUPABASE_ANON_KEY"), Authorization: `Bearer ${env("NEXT_PUBLIC_SUPABASE_ANON_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ question: "e2e anon", answer: "no", visible: false }),
    });
    expect(write.ok).toBe(false);
  });

  test.describe("cliente con sesión", () => {
    test.use({ storageState: AUTH.customer });

    test("no entra al panel, ni a la vista previa, ni a los borradores", async ({ page }) => {
      await page.goto("/admin/contenido");
      await expect(page).toHaveURL(/\/login\?error=sin-acceso/);
      const preview = await page.request.get("/api/admin/contenido/vista-previa", { maxRedirects: 0 });
      expect(preview.status()).toBe(403);
      const token = customerToken();
      test.skip(!token, "No se pudo leer la sesión del cliente.");
      const rows = await rest("site_sections?select=id,draft", token!);
      // RLS: sin rol admin la tabla base no devuelve filas (o niega el acceso).
      if (rows.ok) expect(await rows.json()).toEqual([]);
      const upd = await fetch(`${env("NEXT_PUBLIC_SUPABASE_URL")}/rest/v1/site_settings?id=eq.1`, {
        method: "PATCH",
        headers: { apikey: env("NEXT_PUBLIC_SUPABASE_ANON_KEY"), Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({ seo: {} }),
      });
      if (upd.ok) expect(await upd.json(), "un cliente no puede cambiar ajustes").toEqual([]);
    });
  });
});

test.describe("CMS: panel", () => {
  test.use({ storageState: AUTH.admin });

  // Respaldo en la BD (con su propio tiempo, aunque la prueba venza): borra SOLO lo que dejó la
  // cuenta E2E en Privacidad y en los ajustes globales; nunca borradores del dueño.
  test.afterEach(async ({}, info) => {
    if (!info.title.startsWith("editor:")) return;
    const db = await dbClient();
    try {
      const { rows } = await db.query("select id from public.profiles where email = $1", [env("E2E_ADMIN_EMAIL")]);
      const me = rows[0]?.id as string | undefined;
      if (!me) return;
      await db.query("delete from public.site_sections where page = 'privacidad' and published_at is null and updated_by = $1", [me]);
      await db.query("update public.site_sections set draft = null, draft_visible = null, draft_position = null, draft_deleted = false where page = 'privacidad' and updated_by = $1", [me]);
      await db.query("delete from public.site_drafts where updated_by = $1", [me]);
      await db.query("delete from public.site_faqs where published_at is null and updated_by = $1", [me]);
      await db.query("update public.site_faqs set draft = null, draft_position = null, draft_deleted = false where updated_by = $1 and (draft is not null or draft_position is not null or draft_deleted)", [me]);
    } finally {
      await db.end();
    }
  });

  test("/admin/contenido abre el editor visual con la vista previa", async ({ page }) => {
    const res = await page.goto("/admin/contenido");
    expect(res?.status()).toBe(200);
    await expect(page).toHaveURL(/\/admin\/contenido\/editor/);
    const editor = page.getByTestId("theme-editor");
    await expect(editor).toBeVisible();
    expect(await page.getByTestId("editor-section").count()).toBeGreaterThan(0);
    for (const g of ["Encabezado", "Pie de página", "Configuración del tema"]) await expect(editor.getByRole("heading", { name: g })).toBeVisible();
    const frame = page.frameLocator('[data-testid="preview-frame"]');
    await expect(frame.locator("main#contenido")).toBeAttached({ timeout: 45_000 });
    await expect(frame.locator("[data-cms-section]").first()).toBeAttached();
    // Las pestañas clásicas siguen como respaldo "avanzado".
    await page.goto("/admin/contenido?tab=menu");
    await expect(page.getByRole("navigation", { name: "Contenido" }).getByRole("link", { name: "Menú y footer", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("editor: agregar, editar, ocultar, ordenar y descartar actualiza la vista previa sin tocar la tienda", async ({ page, browser, baseURL }) => {
    test.skip(isMobile(page), "Se prueba una vez (escritorio) para no repetir escrituras en la base real.");
    test.setTimeout(420_000);
    const marker = `E2E editor ${Date.now().toString(36)}`;
    // Página Privacidad: el dueño trabaja en la Portada; aquí la prueba crea su propia sección y la descarta.
    await page.goto("/admin/contenido/editor?pagina=privacidad");
    const publishBtn = page.getByRole("button", { name: /^Publicar/ });
    await expect(page.getByTestId("theme-editor")).toBeVisible();
    const frame = page.frameLocator('[data-testid="preview-frame"]');
    await expect(frame.locator("main#contenido")).toBeAttached({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    test.skip(await publishBtn.isEnabled(), "Hay cambios sin publicar del dueño (en esta página o globales): no se tocan.");
    const status = page.getByTestId("save-status");
    const back = () => page.getByRole("button", { name: "Volver a la lista" }).click();

    const discardAll = async () => {
      if (!(await publishBtn.isEnabled())) return;
      await page.getByLabel("Más acciones").click();
      await page.getByRole("menuitem", { name: "Descartar cambios" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Descartar cambios" }).click();
      await expect(publishBtn).toBeDisabled({ timeout: 20_000 });
    };

    try {
      // 1) Agregar una sección desde la biblioteca y editar su título: borrador + vista previa al tiro.
      await page.getByRole("button", { name: "Agregar sección" }).click();
      await page.getByRole("dialog").getByRole("button", { name: /^Banner de temporada/ }).click();
      await expect(page.locator(".tpanel__title")).toHaveText("Banner de temporada");
      await page.locator('input[id$="-title"]').first().fill(marker);
      await expect(status).toHaveText("Borrador guardado", { timeout: 45_000 });
      await expect(frame.locator("[data-cms-section]").getByText(marker)).toBeVisible({ timeout: 20_000 });
      await back();
      const row = page.getByTestId("editor-section").filter({ hasText: marker });
      const id = await row.getAttribute("data-section-id");
      const inFrame = frame.locator(`[data-cms-section="${id}"]`);
      await expect(publishBtn).toBeEnabled();

      // Un visitante sin sesión sigue viendo lo publicado.
      const visitor = await browser.newContext({ baseURL });
      expect(await (await visitor.request.get("/privacidad")).text()).not.toContain(marker);
      await visitor.close();

      // 2) Clic en la vista previa selecciona en la barra lateral.
      await frame.locator("footer.footer").click({ position: { x: 40, y: 40 } });
      await expect(page.locator(".tpanel__title")).toHaveText("Pie de página");
      await back();

      // 3) Ordenar: subir la sección nueva la deja primera en la vista previa.
      await row.getByRole("button", { name: /Más opciones/ }).click();
      await page.getByRole("menuitem", { name: "Subir" }).click();
      await expect(status).toHaveText("Borrador guardado", { timeout: 45_000 });
      await expect.poll(async () => frame.locator("[data-cms-section]").first().getAttribute("data-cms-section"), { timeout: 20_000 }).toBe(id);

      // 4) Ocultar y deshacer.
      await row.getByRole("button", { name: "Ocultar Banner de temporada" }).click();
      await expect(inFrame).toHaveCount(0, { timeout: 20_000 });
      await page.getByRole("button", { name: "Deshacer" }).click();
      await expect(inFrame).toHaveCount(1, { timeout: 20_000 });

      // 5) Ajustes globales: también borrador, visibles al tiro en la vista previa.
      await page.getByRole("button", { name: "Barra de anuncios" }).first().click();
      await page.getByRole("button", { name: "+ Agregar frase" }).click();
      await page.getByLabel(/^Frase \d+$/).last().fill(`${marker} anuncio`);
      await expect(status).toHaveText("Borrador guardado", { timeout: 45_000 });
      await expect(frame.locator(".announce").getByText(`${marker} anuncio`).first()).toBeAttached({ timeout: 20_000 });
      await back();
      await page.getByRole("button", { name: "Marca, contacto y políticas" }).click();
      await page.locator("#g-brand-claim").fill(`${marker} frase`);
      await expect(status).toHaveText("Borrador guardado", { timeout: 45_000 });
      await expect(frame.locator("footer.footer").getByText(`${marker} frase`)).toBeAttached({ timeout: 20_000 });
      await back();
      await page.getByRole("button", { name: "Preguntas frecuentes" }).click();
      const faqs = page.getByTestId("editor-faq");
      const before = await faqs.count();
      await page.getByRole("button", { name: "Agregar pregunta" }).click();
      await expect(faqs).toHaveCount(before + 1, { timeout: 20_000 });
      // La pregunta nueva se abre sola para escribirla.
      await faqs.last().locator('input[id^="fq-"]').fill(`${marker} pregunta?`);
      await expect(status).toHaveText("Borrador guardado", { timeout: 45_000 });
      await back();
      const v2 = await browser.newContext({ baseURL });
      const html = await (await v2.request.get("/")).text();
      await v2.close();
      expect(html, "nada llegó a la tienda").not.toContain(marker);

      // 6) Publicar con conflicto: si otro admin publicó, avisa y no publica nada.
      const db = await dbClient();
      try {
        await db.query("update public.site_settings set publish_version = publish_version + 1 where id = 1");
      } finally {
        await db.end();
      }
      await publishBtn.click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByText(`Nueva pregunta: ${marker} pregunta?`)).toBeVisible();
      await expect(dlg.getByText("Barra de anuncios")).toBeVisible();
      await dlg.getByRole("button", { name: "Publicar ahora" }).click();
      await expect(dlg.getByRole("heading", { name: "Otro administrador publicó" })).toBeVisible({ timeout: 20_000 });
      await dlg.getByRole("button", { name: "Cancelar" }).click();

      // 7) Celular: el marco toma 390 px.
      const devices = page.getByRole("group", { name: "Tamaño de la vista previa" });
      await devices.getByRole("button", { name: "Celular" }).click();
      await expect.poll(async () => Math.round((await page.locator(".tframe").boundingBox())?.width ?? 0)).toBe(390);
      await devices.getByRole("button", { name: "Escritorio" }).click();

      // 8) Descartar: todo vuelve a lo publicado (la sección nueva y la pregunta nueva se borran).
      await discardAll();
      await expect(frame.getByText(marker)).toHaveCount(0, { timeout: 20_000 });
    } finally {
      await discardAll().catch(() => undefined);
    }
  });

  test("publicar un cambio reversible y revertirlo (solo con E2E_ALLOW_PUBLISH=1)", async ({ page, browser, baseURL }) => {
    test.skip(isMobile(page) || process.env.E2E_ALLOW_PUBLISH !== "1", "Publica en la base real: solo a pedido (E2E_ALLOW_PUBLISH=1).");
    test.setTimeout(180_000);
    const started = new Date();
    const marker = `E2E publicado ${Date.now().toString(36)}`;
    await page.goto("/admin/contenido/editor");
    const publishBtn = page.getByRole("button", { name: /^Publicar/ });
    test.skip(await publishBtn.isEnabled(), "Hay cambios sin publicar del dueño: no se tocan.");
    const status = page.getByTestId("save-status");
    const banner = page.getByTestId("editor-section").filter({ hasText: "Banner de temporada" }).first();
    const bannerId = (await banner.getAttribute("data-section-id"))!;
    await banner.getByRole("button", { name: /^Banner de temporada/ }).click();
    const text = page.locator('textarea[id$="-text"]').first();
    const original = await text.inputValue();
    const publish = async () => {
      await expect(status).toHaveText("Borrador guardado", { timeout: 15_000 });
      await publishBtn.click();
      await page.getByRole("dialog").getByRole("button", { name: "Publicar ahora" }).click();
      await expect(page.getByRole("status").filter({ hasText: /Publicado/ })).toBeVisible({ timeout: 30_000 });
    };
    const visitorHtml = async () => {
      const v = await browser.newContext({ baseURL });
      const html = await (await v.request.get("/")).text();
      await v.close();
      return html;
    };
    try {
      await text.fill(marker);
      await publish();
      await expect.poll(visitorHtml, { timeout: 30_000 }).toContain(marker);
    } finally {
      // Revertir al texto original y publicar de nuevo.
      await page.goto("/admin/contenido/editor");
      await page.getByTestId("editor-section").filter({ hasText: "Banner de temporada" }).first().getByRole("button", { name: /^Banner de temporada/ }).click();
      await page.locator('textarea[id$="-text"]').first().fill(original);
      await publish();
      await expect.poll(visitorHtml, { timeout: 30_000 }).not.toContain(marker);
      // Limpia las versiones del historial que creó la prueba.
      const db = await dbClient();
      try {
        await db.query("delete from public.site_revisions where entity = 'section' and entity_id = $1 and created_at >= $2", [bannerId, started.toISOString()]);
      } finally {
        await db.end();
      }
    }
  });

  test("pregunta frecuente oculta: se crea y se elimina sin aparecer en la tienda", async ({ page }) => {
    test.skip(isMobile(page), "Se prueba una vez (escritorio).");
    const q = `¿Pregunta E2E ${Date.now().toString(36)}?`;
    await page.goto("/admin/contenido?tab=faq");
    await page.getByRole("button", { name: "+ Agregar pregunta" }).click();
    const form = page.locator(".aform").filter({ hasText: "Nueva pregunta" });
    await form.locator("#faq-nueva-q").fill(q);
    await form.locator("#faq-nueva-a").fill("Respuesta de prueba automática.");
    await form.getByRole("checkbox", { name: "Visible" }).uncheck();
    await form.getByRole("button", { name: "Agregar pregunta" }).click();
    const item = page.locator(".cms-faq").filter({ hasText: q });
    try {
      await expect(item).toBeVisible();
      await expect(item.getByText("Oculta")).toBeVisible();
      const html = await (await page.request.get("/")).text();
      expect(html).not.toContain(q);
    } finally {
      if (await item.count()) {
        await item.locator("summary").click();
        page.once("dialog", (d) => void d.accept());
        await item.getByRole("button", { name: "Eliminar" }).click();
        await expect(page.locator(".cms-faq").filter({ hasText: q })).toHaveCount(0);
      }
      // La versión "Antes de eliminar" de la pregunta de prueba no se queda en el historial.
      const db = await dbClient();
      try {
        await db.query("delete from public.site_revisions where entity = 'faq' and data->>'question' = $1", [q]);
      } finally {
        await db.end();
      }
    }
  });
});
