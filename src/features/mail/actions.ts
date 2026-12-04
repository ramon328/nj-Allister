"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { flatten, type FormState } from "@/lib/form-state";
import { decryptSecret } from "@/lib/mail/crypto";
import { revokeToken } from "@/lib/mail/google";
import type { Json } from "@/lib/supabase/database.types";
import { isMailTemplateKey } from "./keys";
import { getEncryptedRefreshToken, getMailBrand, getMailSettings } from "./settings";
import { deliver } from "./send";
import { defaultTemplateCopy, renderOrderEmail, renderSaleNotice, sampleOrderMailData } from "./templates";
import type { MailTemplateKey, MailTemplateOverrides, RenderedMail } from "./types";

const PATH = "/admin/correo";
const email = z.string().trim().toLowerCase().email("Correo inválido.").max(254);

/* ---------- remitente ---------- */

const senderSchema = z.object({
  from_name: z.string().trim().min(2, "Escribe el nombre del remitente.").max(80).refine((v) => !/[<>"\r\n]/.test(v), "Sin comillas, < > ni saltos de línea."),
  reply_to: z.union([z.literal(""), email]).transform((v) => (v ? v : null)),
  notify_emails: z
    .string()
    .max(2000)
    .transform((v) => [...new Set(v.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))])
    .superRefine((list, ctx) => {
      const bad = list.filter((e) => !email.safeParse(e).success);
      if (bad.length) ctx.addIssue({ code: "custom", message: `Correo inválido: ${bad.slice(0, 3).join(", ")}` });
      if (list.length > 10) ctx.addIssue({ code: "custom", message: "Máximo 10 destinatarios." });
    }),
});

export async function saveMailSender(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = senderSchema.safeParse({ from_name: formData.get("from_name") ?? "", reply_to: formData.get("reply_to") ?? "", notify_emails: formData.get("notify_emails") ?? "" });
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos marcados." };
  const { error } = await createAdminClient().from("mail_settings").update(parsed.data).eq("id", true);
  if (error) return { status: "error", message: "No se pudo guardar. Intenta de nuevo." };
  revalidatePath(PATH);
  return { status: "success", message: "Remitente guardado." };
}

/* ---------- proveedor (Gmail / Klaviyo) ---------- */

const providerSchema = z.enum(["gmail", "klaviyo"], { message: "Elige Gmail o Klaviyo." });

export async function saveMailProvider(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = providerSchema.safeParse(formData.get("provider"));
  if (!parsed.success) return { status: "error", fieldErrors: { provider: "Elige Gmail o Klaviyo." }, message: "Revisa el proveedor." };
  const { error } = await createAdminClient().from("mail_settings").update({ provider: parsed.data }).eq("id", true);
  if (error) {
    console.error("[mail] proveedor", error.message);
    return { status: "error", message: error.code === "42703" ? "Falta aplicar la migración 0024 (npm run db:migrate)." : "No se pudo guardar. Intenta de nuevo." };
  }
  revalidatePath(PATH);
  return { status: "success", message: parsed.data === "klaviyo" ? "Listo: los correos al cliente saldrán por Klaviyo (con respaldo Gmail)." : "Listo: los correos al cliente saldrán por Gmail." };
}

/* ---------- plantillas ---------- */

const copySchema = z.object({
  subject: z.string().trim().max(200, "Máximo 200 caracteres.").refine((v) => !/[\r\n]/.test(v), "El asunto va en una sola línea."),
  heading: z.string().trim().max(200, "Máximo 200 caracteres."),
  intro: z.string().trim().max(2000, "Máximo 2000 caracteres."),
});

function toOverrides(d: z.infer<typeof copySchema>): MailTemplateOverrides {
  const o: MailTemplateOverrides = {};
  if (d.subject) o.subject = d.subject;
  if (d.heading) o.heading = d.heading;
  if (d.intro) o.intro = d.intro;
  return o;
}

async function writeTemplateState(key: MailTemplateKey, patch: { enabled?: boolean; overrides?: MailTemplateOverrides | null }): Promise<boolean> {
  const s = await getMailSettings();
  const update: { enabled?: Json; overrides?: Json } = {};
  if (patch.enabled !== undefined) update.enabled = { ...s.enabled, [key]: patch.enabled };
  if (patch.overrides !== undefined) {
    const next: Partial<Record<MailTemplateKey, MailTemplateOverrides>> = { ...s.overrides };
    if (patch.overrides && Object.keys(patch.overrides).length) next[key] = patch.overrides;
    else delete next[key];
    update.overrides = next as Json;
  }
  const { error } = await createAdminClient().from("mail_settings").update(update).eq("id", true);
  if (error) console.error("[mail] plantilla", error.message);
  return !error;
}

export async function saveMailTemplate(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const key = formData.get("key");
  if (!isMailTemplateKey(key)) return { status: "error", message: "Plantilla inválida." };
  const parsed = copySchema.safeParse({ subject: formData.get("subject") ?? "", heading: formData.get("heading") ?? "", intro: formData.get("intro") ?? "" });
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos marcados." };
  // Lo que coincide con el texto por defecto no se guarda: así futuras mejoras del texto base se aplican.
  const def = defaultTemplateCopy[key];
  const d = parsed.data;
  const ok = await writeTemplateState(key, { overrides: toOverrides({ subject: d.subject === def.subject ? "" : d.subject, heading: d.heading === def.heading ? "" : d.heading, intro: d.intro === def.intro ? "" : d.intro }) });
  if (!ok) return { status: "error", message: "No se pudo guardar. Intenta de nuevo." };
  revalidatePath(PATH);
  return { status: "success", message: "Plantilla guardada." };
}

export async function resetMailTemplate(key: string): Promise<FormState> {
  await assertAdmin();
  if (!isMailTemplateKey(key)) return { status: "error", message: "Plantilla inválida." };
  const ok = await writeTemplateState(key, { overrides: null });
  revalidatePath(PATH);
  return ok ? { status: "success", message: "Texto por defecto restaurado." } : { status: "error", message: "No se pudo restaurar." };
}

export async function toggleMailTemplate(key: string, enabled: boolean): Promise<FormState> {
  await assertAdmin();
  if (!isMailTemplateKey(key) || typeof enabled !== "boolean") return { status: "error", message: "Plantilla inválida." };
  const ok = await writeTemplateState(key, { enabled });
  revalidatePath(PATH);
  return ok ? { status: "success", message: enabled ? "Activada." : "Desactivada." } : { status: "error", message: "No se pudo cambiar." };
}

async function renderSample(key: MailTemplateKey, overrides: MailTemplateOverrides): Promise<RenderedMail> {
  const settings = await getMailSettings();
  const brand = await getMailBrand(settings);
  const data = sampleOrderMailData();
  return key === "sale_notice" ? renderSaleNotice(data, brand, overrides) : renderOrderEmail(key, data, brand, overrides);
}

/** Vista previa con datos de ejemplo y los textos que se están editando (sin guardar). */
export async function previewMailTemplate(key: string, copy: { subject: string; heading: string; intro: string }): Promise<{ ok: true; subject: string; html: string } | { ok: false; message: string }> {
  await assertAdmin();
  if (!isMailTemplateKey(key)) return { ok: false, message: "Plantilla inválida." };
  const parsed = copySchema.safeParse(copy);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Texto inválido." };
  try {
    const r = await renderSample(key, toOverrides(parsed.data));
    return { ok: true, subject: r.subject, html: r.html };
  } catch (e) {
    console.error("[mail] preview", e);
    return { ok: false, message: "No se pudo generar la vista previa." };
  }
}

/** Envía la plantilla con datos de ejemplo a una dirección. Limitado y registrado como prueba. */
export async function sendMailTest(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await assertAdmin();
  const key = formData.get("key");
  if (!isMailTemplateKey(key)) return { status: "error", message: "Plantilla inválida." };
  const to = email.safeParse(formData.get("test_to") ?? "");
  if (!to.success) return { status: "error", fieldErrors: { test_to: "Escribe un correo válido." }, message: "Revisa el correo de destino." };
  const copy = copySchema.safeParse({ subject: formData.get("subject") ?? "", heading: formData.get("heading") ?? "", intro: formData.get("intro") ?? "" });
  if (!copy.success) return { status: "error", fieldErrors: flatten(copy.error), message: "Revisa los textos." };

  const db = createAdminClient();
  const { data: allowed } = await db.rpc("rate_allow", { p_key: `mailtest:${me.id}`, p_max: 5, p_window_min: 10, p_max_day: 40 });
  if (allowed !== true) return { status: "error", message: "Demasiadas pruebas seguidas. Espera unos minutos." };

  const settings = await getMailSettings();
  const mail = await renderSample(key, toOverrides(copy.data));
  const r = await deliver({ settings, templateKey: `prueba:${key}`, orderId: null, to: [to.data], mail: { ...mail, subject: `[Prueba] ${mail.subject}` }, idempotencyKey: null });
  revalidatePath(PATH);
  if (r.status === "sent") return { status: "success", message: `Prueba enviada a ${to.data}${r.provider === "resend" ? " (vía Resend)" : ""}.` };
  if (r.status === "skipped") return { status: "error", message: "No hay una cuenta de correo conectada." };
  return { status: "error", message: `No se pudo enviar: ${r.error ?? "error desconocido"}` };
}

/* ---------- conexión ---------- */

export async function disconnectGoogle(): Promise<FormState> {
  const me = await assertAdmin();
  const enc = await getEncryptedRefreshToken();
  if (enc) {
    try {
      await revokeToken(decryptSecret(enc));
    } catch (e) {
      console.error("[google] no se pudo revocar", e instanceof Error ? e.message : e);
    }
  }
  const { error } = await createAdminClient()
    .from("mail_settings")
    .update({ google_email: null, google_refresh_token_enc: null, connected_at: null, needs_reconnect: false, last_error: null })
    .eq("id", true);
  if (error) return { status: "error", message: "No se pudo desconectar. Intenta de nuevo." };
  console.log(`[google] correo desconectado por ${me.email}`);
  revalidatePath(PATH);
  return { status: "success", message: "Cuenta desconectada." };
}
