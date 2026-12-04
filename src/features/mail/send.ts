import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, tokenKeyConfigured } from "@/lib/mail/crypto";
import { GoogleError, googleOAuthConfigured } from "@/lib/mail/google";
import { sendGmail } from "@/lib/mail/gmail";
import { mailConfigured as resendConfigured, sendMail as sendResend } from "@/lib/mail";
import type { RenderedMail } from "./types";
import { getEncryptedRefreshToken, markNeedsReconnect, type MailSettingsView } from "./settings";

export type DeliveryResult = { status: "sent" | "failed" | "skipped" | "duplicate"; provider?: "gmail" | "resend"; error?: string };
export type TransportKind = "gmail" | "resend" | null;

type Transport = { kind: "gmail"; refreshToken: string; fromEmail: string } | { kind: "resend" };

/** Qué canal se usaría ahora (para mostrar en el panel). */
export function activeTransportKind(settings: MailSettingsView, hasToken: boolean): TransportKind {
  if (hasToken && settings.googleEmail && !settings.needsReconnect && googleOAuthConfigured() && tokenKeyConfigured()) return "gmail";
  return resendConfigured() ? "resend" : null;
}

async function resolveTransports(settings: MailSettingsView): Promise<Transport[]> {
  const out: Transport[] = [];
  const enc = settings.googleEmail && !settings.needsReconnect ? await getEncryptedRefreshToken() : null;
  if (enc && settings.googleEmail && googleOAuthConfigured() && tokenKeyConfigured()) {
    try {
      out.push({ kind: "gmail", refreshToken: decryptSecret(enc), fromEmail: settings.googleEmail });
    } catch (e) {
      console.error("[mail] no se pudo descifrar el token de Google", e instanceof Error ? e.message : e);
    }
  }
  if (resendConfigured()) out.push({ kind: "resend" });
  return out;
}

const truncate = (s: string, n = 500) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Reserva el envío en mail_log. Con idempotency_key, solo una ejecución gana:
 * si ya existe enviada (o enviándose hace < 10 min) devuelve null.
 */
async function claim(row: { template_key: string; order_id: string | null; to_email: string; subject: string; idempotency_key: string | null }): Promise<number | null> {
  const db = createAdminClient();
  const { data, error } = await db.from("mail_log").insert({ ...row, status: "sending" }).select("id").single();
  if (data) return data.id;
  if (error?.code !== "23505" || !row.idempotency_key) {
    console.error("[mail] log", error?.message);
    return null;
  }
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data: again } = await db
    .from("mail_log")
    .update({ status: "sending", error: null, created_at: new Date().toISOString(), to_email: row.to_email, subject: row.subject })
    .eq("idempotency_key", row.idempotency_key)
    .or(`status.eq.failed,and(status.eq.sending,created_at.lt."${stale}")`)
    .select("id")
    .maybeSingle();
  return again?.id ?? null;
}

export async function logSkipped(row: { template_key: string; order_id: string | null; to_email?: string; subject?: string; reason: string }): Promise<void> {
  const { error } = await createAdminClient().from("mail_log").insert({ template_key: row.template_key, order_id: row.order_id, to_email: row.to_email ?? "", subject: row.subject ?? "", status: "skipped", error: row.reason });
  if (error) console.error("[mail] log", error.message);
}

/**
 * Envía un correo ya renderizado por Gmail (cuenta conectada) o, si no hay, por Resend.
 * Nunca lanza: devuelve el resultado y deja el registro en mail_log.
 */
export async function deliver(opts: {
  settings: MailSettingsView;
  templateKey: string;
  orderId: string | null;
  to: string[];
  mail: RenderedMail;
  idempotencyKey: string | null;
}): Promise<DeliveryResult> {
  const toEmail = opts.to.join(", ");
  try {
    const transports = await resolveTransports(opts.settings);
    if (!transports.length) {
      await logSkipped({ template_key: opts.templateKey, order_id: opts.orderId, to_email: toEmail, subject: opts.mail.subject, reason: "Sin cuenta de correo conectada." });
      return { status: "skipped", error: "Sin cuenta de correo conectada." };
    }
    const logId = await claim({ template_key: opts.templateKey, order_id: opts.orderId, to_email: toEmail, subject: opts.mail.subject, idempotency_key: opts.idempotencyKey });
    if (logId === null) return { status: "duplicate" };

    const db = createAdminClient();
    let lastError = "Error desconocido";
    for (const t of transports) {
      try {
        if (t.kind === "gmail") {
          const { id } = await sendGmail(t.refreshToken, {
            fromEmail: t.fromEmail,
            fromName: opts.settings.fromName,
            to: opts.to,
            replyTo: opts.settings.replyTo,
            subject: opts.mail.subject,
            html: opts.mail.html,
            text: opts.mail.text,
          });
          await db.from("mail_log").update({ status: "sent", provider: "gmail", gmail_message_id: id, error: null }).eq("id", logId);
          return { status: "sent", provider: "gmail" };
        }
        const r = await sendResend({ to: opts.to, subject: opts.mail.subject, html: opts.mail.html, text: opts.mail.text, replyTo: opts.settings.replyTo ?? undefined, idempotencyKey: opts.idempotencyKey ?? undefined });
        if (!r.sent) throw new Error(r.motivo ?? "Resend no envió el correo");
        await db.from("mail_log").update({ status: "sent", provider: "resend", gmail_message_id: null, error: null }).eq("id", logId);
        return { status: "sent", provider: "resend" };
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        if (e instanceof GoogleError && e.code === "invalid_grant") {
          await markNeedsReconnect("Google rechazó el acceso (token revocado o vencido). Vuelve a conectar la cuenta.");
        }
        console.error(`[mail] ${t.kind} falló`, opts.templateKey, opts.orderId ?? "", lastError);
      }
    }
    await db.from("mail_log").update({ status: "failed", error: truncate(lastError) }).eq("id", logId);
    return { status: "failed", error: lastError };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[mail] deliver", opts.templateKey, msg);
    return { status: "failed", error: msg };
  }
}

/** ¿Ya quedó enviado este correo (por cualquier proveedor)? Evita que el respaldo Gmail duplique uno ya delegado a Klaviyo. */
export async function alreadySent(idempotencyKey: string): Promise<boolean> {
  const { data } = await createAdminClient().from("mail_log").select("id").eq("idempotency_key", idempotencyKey).eq("status", "sent").maybeSingle();
  return Boolean(data);
}

/** Registra un correo delegado a Klaviyo (Klaviyo aceptó el evento; el Flow hace el envío). */
export async function logKlaviyoSent(row: { template_key: string; order_id: string; to_email: string; subject: string; idempotency_key: string }): Promise<void> {
  const { error } = await createAdminClient()
    .from("mail_log")
    .upsert({ ...row, status: "sent", provider: "klaviyo", error: null, gmail_message_id: null }, { onConflict: "idempotency_key" });
  if (error) console.error("[mail] log", error.message);
}
