import {
  test, expect, AUTH, admin, catalogCards, customer, gotoApp, loginViaForm, openUserMenu, saveSession, storedSessionValid, userMenuButton,
} from "./helpers";

test.describe("Cuenta — sin sesión", () => {
  test("el menú de usuario ofrece Entrar y Crear cuenta", async ({ page }) => {
    await gotoApp(page, "/coleccion");
    await expect(userMenuButton(page)).toHaveAccessibleName("Cuenta: entrar o crear cuenta");
    const panel = await openUserMenu(page);
    await expect(panel.getByRole("link", { name: "Entrar" })).toHaveAttribute("href", /modo=entrar&next=%2Fcoleccion/);
    await expect(panel.getByRole("link", { name: "Crear cuenta" })).toHaveAttribute("href", /modo=registro/);
    await expect(panel.getByText("Panel de administrador")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  });

  test("/cuenta/me-gusta y /cuenta/compras piden entrar", async ({ page }) => {
    for (const url of ["/cuenta/me-gusta", "/cuenta/compras"]) {
      await gotoApp(page, url);
      await expect(page.getByRole("heading", { name: "Mi cuenta" })).toBeVisible();
      await expect(page.getByLabel("Contraseña")).toBeVisible();
    }
  });

  test("entrar sin datos marca los campos", async ({ page }) => {
    await gotoApp(page, "/cuenta?modo=entrar");
    const form = page.locator("form").filter({ has: page.getByLabel("Contraseña") });
    await form.getByRole("button", { name: "Entrar" }).click();
    await expect(form.getByText("Escribe tu correo.")).toBeVisible();
    await expect(form.getByLabel("Correo")).toBeFocused();
  });

  // El login tiene límite de 10 intentos cada 10 min por IP: estas pruebas van solo en escritorio.
  test.describe("login real", () => {
    test.skip(({ isMobile }) => isMobile, "Límite de intentos de login: solo en escritorio.");

    test("una contraseña incorrecta muestra un error", async ({ page }) => {
      await loginViaForm(page, customer().email, "contraseña-incorrecta-e2e");
      await expect(page.getByRole("alert").filter({ hasText: "Correo o contraseña incorrectos." })).toBeVisible();
      await expect(page).toHaveURL(/\/cuenta/);
    });

    test("entrar y cerrar sesión", async ({ page, browser, baseURL }) => {
      const qa = customer();
      await loginViaForm(page, qa.email, qa.password);
      await expect(page).toHaveURL(/\/cuenta$/);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(userMenuButton(page)).toHaveAccessibleName(/^Tu cuenta: /);
      const panel = await openUserMenu(page);
      await panel.getByRole("button", { name: "Cerrar sesión" }).click();
      await expect(page.getByRole("heading", { name: "Mi cuenta" })).toBeVisible();
      await expect(userMenuButton(page)).toHaveAccessibleName("Cuenta: entrar o crear cuenta");
      const res = await page.request.get("/api/cuenta/resumen");
      expect((await res.json()).user).toBeNull();

      // Supabase cierra la sesión en todos los dispositivos: si la sesión guardada murió, se rehace.
      if (!(await storedSessionValid(browser, AUTH.customer, qa.email, baseURL!))) await saveSession(browser, AUTH.customer, qa, baseURL!);
    });

    test("el corazón sin sesión vuelve a la ficha después de entrar", async ({ page, request }) => {
      const qa = customer();
      const [card] = await catalogCards(request);
      await gotoApp(page, `/lentes/${card.slug}`);
      await page.locator(".product__info").getByRole("button", { name: "Agregar a Me gusta" }).click();
      await expect(page).toHaveURL(/\/cuenta\?next=/);
      const form = page.locator("form").filter({ has: page.getByLabel("Contraseña") });
      await form.getByLabel("Correo").fill(qa.email);
      await form.getByLabel("Contraseña").fill(qa.password);
      await form.getByRole("button", { name: "Entrar" }).click();
      await expect(page).toHaveURL(new RegExp(`/lentes/${card.slug}$`));
      // Un login nuevo puede invalidar la sesión guardada del cliente: esta pasa a ser la vigente.
      await page.context().storageState({ path: AUTH.customer });
      // No se marcó nada: el corazón sigue sin marcar.
      await expect(page.locator(".product__info").getByRole("button", { name: "Agregar a Me gusta" })).toHaveAttribute("aria-pressed", "false");
    });
  });
});

test.describe("Cuenta — cliente", () => {
  test.use({ storageState: AUTH.customer });

  test("el menú de usuario muestra perfil, compras y me gusta, sin panel de administrador", async ({ page }) => {
    await gotoApp(page, "/");
    await expect(userMenuButton(page)).toHaveAccessibleName(/^Tu cuenta: /);
    const panel = await openUserMenu(page);
    await expect(panel.getByText(customer().email)).toBeVisible();
    await expect(panel.getByRole("link", { name: "Mi perfil" })).toHaveAttribute("href", "/cuenta");
    await expect(panel.getByRole("link", { name: "Mis compras" })).toHaveAttribute("href", "/cuenta/compras");
    await expect(panel.getByRole("link", { name: /^Me gusta/ })).toHaveAttribute("href", "/cuenta/me-gusta");
    await expect(panel.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
    await expect(panel.getByText("Panel de administrador")).toHaveCount(0);
  });

  test.describe("perfil", () => {
    let original = { name: "", phone: "" };
    test.beforeEach(async ({ page }) => {
      await gotoApp(page, "/cuenta");
      original = { name: await page.getByLabel("Nombre y apellido").inputValue(), phone: await page.getByLabel("Teléfono").inputValue() };
    });
    test.afterEach(async ({ page }) => {
      await gotoApp(page, "/cuenta");
      const name = page.getByLabel("Nombre y apellido");
      const phone = page.getByLabel("Teléfono");
      if ((await name.inputValue()) === original.name && (await phone.inputValue()) === original.phone) return;
      await name.fill(original.name);
      await phone.fill(original.phone);
      await page.getByRole("button", { name: "Guardar cambios" }).click();
      await expect(page.getByText("Datos guardados.")).toBeVisible();
      await page.reload();
      await expect(page.getByLabel("Nombre y apellido")).toHaveValue(original.name);
      await expect(page.getByLabel("Teléfono")).toHaveValue(original.phone);
    });

    test("editar nombre y teléfono los guarda (y el teléfono queda normalizado)", async ({ page }) => {
      await page.getByLabel("Nombre y apellido").fill("QA Cliente E2E Ñandú");
      await page.getByLabel("Teléfono").fill("912345678");
      await page.getByRole("button", { name: "Guardar cambios" }).click();
      await expect(page.getByText("Datos guardados.")).toBeVisible();
      await page.reload();
      await expect(page.getByLabel("Nombre y apellido")).toHaveValue("QA Cliente E2E Ñandú");
      await expect(page.getByLabel("Teléfono")).toHaveValue("+56 9 1234 5678");
      await expect(userMenuButton(page)).toHaveAccessibleName("Tu cuenta: QA Cliente E2E Ñandú");
    });

    test("un teléfono inválido muestra el error y no guarda", async ({ page }) => {
      await page.getByLabel("Teléfono").fill("123");
      await page.getByRole("button", { name: "Guardar cambios" }).click();
      const phone = page.getByLabel("Teléfono");
      await expect(phone).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText(/Escribe un teléfono chileno válido/)).toBeVisible();
      await expect(page.getByText("Datos guardados.")).toHaveCount(0);
      await expect(phone).toBeFocused();
    });
  });

  test("el formulario de contraseña valida sin cambiar nada", async ({ page }) => {
    await gotoApp(page, "/cuenta");
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Cambiar contraseña" }) });
    await form.getByLabel("Nueva contraseña", { exact: true }).fill("corta");
    await form.getByLabel("Repite la nueva contraseña").fill("corta");
    await form.getByRole("button", { name: "Cambiar contraseña" }).click();
    await expect(form.getByText("La nueva contraseña debe tener al menos 8 caracteres.")).toBeVisible();

    await form.getByLabel("Nueva contraseña", { exact: true }).fill("unaClaveLarga123");
    await form.getByLabel("Repite la nueva contraseña").fill("otraClaveDistinta123");
    await form.getByRole("button", { name: "Cambiar contraseña" }).click();
    await expect(form.getByText("Las contraseñas no coinciden.")).toBeVisible();
    await expect(form.getByText("Contraseña actualizada.")).toHaveCount(0);
  });

  test.describe("me gusta", () => {
    const added: string[] = [];
    test.afterEach(async ({ page }) => {
      // Deja la cuenta QA sin los favoritos que agregó la prueba.
      await gotoApp(page, "/cuenta/me-gusta");
      for (const name of added.splice(0)) {
        const heart = page.getByRole("button", { name: `Quitar de Me gusta: ${name}`, exact: true });
        if ((await heart.count()) === 0) continue;
        await heart.first().click();
        await expect(page.getByRole("button", { name: `Agregar a Me gusta: ${name}`, exact: true }).first()).toBeVisible();
      }
      await page.waitForLoadState("networkidle");
    });

    test("marcar en el catálogo y quitar en /cuenta/me-gusta", async ({ page }) => {
      await gotoApp(page, "/coleccion");
      const before = ((await (await page.request.get("/api/cuenta/resumen")).json()) as { favorites: string[] }).favorites.length;
      const name = ((await page.locator(".pcard__name").first().textContent()) ?? "").trim();
      const heart = page.getByRole("button", { name: `Agregar a Me gusta: ${name}`, exact: true }).first();
      await heart.click();
      added.push(name);
      await expect(page.getByRole("button", { name: `Quitar de Me gusta: ${name}`, exact: true }).first()).toHaveAttribute("aria-pressed", "true");
      await expect.poll(async () => ((await (await page.request.get("/api/cuenta/resumen")).json()) as { favorites: string[] }).favorites.length).toBe(before + 1);

      await gotoApp(page, "/cuenta/me-gusta");
      await expect(page.locator(".acct-favs .pcard__name", { hasText: name }).first()).toBeVisible();
      await page.getByRole("button", { name: `Quitar de Me gusta: ${name}`, exact: true }).first().click();
      await expect(page.getByRole("button", { name: `Agregar a Me gusta: ${name}`, exact: true }).first()).toHaveAttribute("aria-pressed", "false");
      await expect.poll(async () => ((await (await page.request.get("/api/cuenta/resumen")).json()) as { favorites: string[] }).favorites.length).toBe(before);
      await page.reload();
      await expect(page.locator(".acct-favs .pcard__name", { hasText: name })).toHaveCount(0);
    });
  });

  test("/cuenta/compras carga el historial o el estado vacío", async ({ page }) => {
    const res = await gotoApp(page, "/cuenta/compras");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("navigation", { name: "Secciones de tu cuenta" })).toBeVisible();
    await expect(page.getByText("Aún no tienes compras en esta cuenta.").or(page.getByRole("heading", { name: "Historial de compras" }))).toBeAttached();
  });
});

test.describe("Cuenta — administrador", () => {
  test.use({ storageState: AUTH.admin });

  test("el menú de usuario incluye Panel de administrador", async ({ page }) => {
    await gotoApp(page, "/");
    const panel = await openUserMenu(page);
    await expect(panel.getByText(admin().email)).toBeVisible();
    await expect(panel.getByRole("link", { name: "Panel de administrador" })).toHaveAttribute("href", "/admin");
  });
});
