import { statSync } from "node:fs";
import { test as setup } from "@playwright/test";
import { AUTH, admin, customer, saveSession, storedSessionValid } from "./helpers";

/**
 * Sesiones guardadas (storageState) del cliente y del admin QA.
 * El login tiene límite por IP (10 cada 10 min), así que una sesión reciente y válida se reutiliza.
 * Se rehace pasados 30 min: el access token dura 1 h y no queremos que cada contexto lo refresque
 * con el mismo refresh token (Supabase revoca la sesión al detectar reutilización).
 */
const MAX_AGE_MS = 30 * 60_000;
const fresh = (file: string) => {
  try {
    return Date.now() - statSync(file).mtimeMs < MAX_AGE_MS;
  } catch {
    return false;
  }
};

for (const [role, file, creds] of [
  ["cliente", AUTH.customer, customer],
  ["admin", AUTH.admin, admin],
] as const) {
  setup(`sesión ${role}`, async ({ browser, baseURL }) => {
    const c = creds();
    if (fresh(file) && (await storedSessionValid(browser, file, c.email, baseURL!))) return;
    await saveSession(browser, file, c, baseURL!);
  });
}
