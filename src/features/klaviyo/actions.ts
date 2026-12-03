"use server";
import { assertAdmin } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import { createEvent, getAccount, klaviyoConfig, KlaviyoError } from "@/lib/klaviyo";

function errorMessage(e: unknown): string {
  if (e instanceof KlaviyoError) {
    if (e.status === 401) return "Klaviyo rechazó la llave privada (401). Revisa KLAVIYO_PRIVATE_KEY.";
    if (e.status === 403) return "La llave privada no tiene permiso para esto (403). Revisa los permisos (scopes) de la llave en Klaviyo.";
    return `Klaviyo: ${e.message}`;
  }
  if (e instanceof Error && e.name === "TimeoutError") return "Klaviyo no respondió a tiempo. Intenta de nuevo.";
  return "No se pudo conectar con Klaviyo.";
}

/** Panel: verifica la llave privada con GET /api/accounts y muestra el nombre de la cuenta. */
export async function testKlaviyoConnection(): Promise<FormState> {
  await assertAdmin();
  const cfg = klaviyoConfig();
  if (!cfg) return { status: "error", message: "Falta KLAVIYO_PRIVATE_KEY en el servidor." };
  try {
    const account = await getAccount(cfg);
    const siteNote =
      cfg.siteId && account.publicKey && cfg.siteId !== account.publicKey
        ? ` Ojo: NEXT_PUBLIC_KLAVIYO_SITE_ID (${cfg.siteId}) no coincide con la clave pública de la cuenta (${account.publicKey}).`
        : !cfg.siteId && account.publicKey
          ? ` Falta NEXT_PUBLIC_KLAVIYO_SITE_ID: usa ${account.publicKey}.`
          : "";
    return { status: "success", message: `Conectado a la cuenta “${account.name ?? account.id}”.${siteNote}` };
  } catch (e) {
    return { status: "error", message: errorMessage(e) };
  }
}

/** Panel: envía un evento "Allister Test" al perfil del admin para verlo en Klaviyo → Analytics → Metrics. */
export async function sendKlaviyoTestEvent(): Promise<FormState> {
  const me = await assertAdmin();
  const cfg = klaviyoConfig();
  if (!cfg) return { status: "error", message: "Falta KLAVIYO_PRIVATE_KEY en el servidor." };
  try {
    await createEvent(cfg, { metric: "Allister Test", profile: { email: me.email }, properties: { Source: "Panel de administración", SentAt: new Date().toISOString() } });
    return { status: "success", message: `Evento “Allister Test” enviado al perfil ${me.email}. Aparece en Klaviyo → Analytics → Metrics en uno o dos minutos.` };
  } catch (e) {
    return { status: "error", message: errorMessage(e) };
  }
}
