import "./server-only-stub";
import { test, expect } from "@playwright/test";
import { extraReadTools, extraWriteTools } from "@/features/assistant/server/tools-extra";
import { TOOL_LABELS } from "@/features/assistant/types";
import type { SessionProfile } from "@/lib/auth/session";

/** Herramientas nuevas del asistente: etiqueta, esquema JSON simple y argumentos inválidos rechazados antes de tocar la base. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const admin = { id: "00000000-0000-0000-0000-000000000000", email: "admin@example.com", role: "admin" } as SessionProfile;
const tools = [...extraReadTools, ...extraWriteTools];

test("cada herramienta nueva tiene etiqueta en español y parámetros tipo objeto", () => {
  for (const t of tools) {
    expect(TOOL_LABELS[t.name], t.name).toBeTruthy();
    expect(t.parameters.type, t.name).toBe("object");
    expect(t.description.length, t.name).toBeGreaterThan(20);
  }
  expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
});

test("las escrituras son propuestas: argumentos inválidos se rechazan sin ejecutar nada", async () => {
  const byName = new Map(extraWriteTools.map((t) => [t.name, t]));
  const bad: Array<[string, unknown]> = [
    ["crear_promocion", { nombre: "X", etiqueta: "2x1", tipo: "regalo" }],
    ["duplicar_producto", { producto: "ABC", nuevo_sku: "con espacios" }],
    ["editar_marca_politicas", { logo: "https://otro-sitio.com/logo.png" }],
    ["gestionar_post_calendario", { id: "no-uuid", accion: "cancelar" }],
    ["programar_seccion", { seccion: "1", desde: "mañana" }],
  ];
  for (const [name, args] of bad) {
    const r = await byName.get(name)!.prepare(args, { me: admin });
    expect("error" in r, name).toBe(true);
  }
});

test("el reembolso es solo para superadmin (al proponer y al ejecutar)", async () => {
  const t = extraWriteTools.find((x) => x.name === "reembolsar_pedido")!;
  expect(t.superadminOnly).toBe(true);
  expect(await t.prepare({ pedido: "1" }, { me: admin })).toEqual({ error: "Solo un superadmin puede hacer esto." });
  expect((await t.execute({ id: admin.id, number: 1, method: "flow", amount: 1000, total: true }, { me: admin })).ok).toBe(false);
});
