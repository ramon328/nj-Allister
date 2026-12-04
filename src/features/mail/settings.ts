import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { getSiteSettings } from "@/features/cms/queries";
import type { MailBrand, MailProvider, MailTemplateKey, MailTemplateOverrides } from "./types";
import { MAIL_TEMPLATE_KEYS } from "./keys";

/** Ajustes de correo sin secretos: es lo único que llega al panel. */
export type MailSettingsView = {
  googleEmail: string | null;
  connectedAt: string | null;
  needsReconnect: boolean;
  lastError: string | null;
  fromName: string;
  replyTo: string | null;
  notifyEmails: string[];
  enabled: Record<MailTemplateKey, boolean>;
  overrides: Partial<Record<MailTemplateKey, MailTemplateOverrides>>;
  /** Quién envía los correos al cliente: Gmail directo o Klaviyo (evento + Flow, con respaldo Gmail). */
  provider: MailProvider;
};

const BASE_COLS = "google_email, connected_at, needs_reconnect, last_error, from_name, reply_to, notify_emails, enabled, overrides";
const SAFE_COLS = `${BASE_COLS}, provider`;

const overridesSchema = z.object({ subject: z.string().max(200).optional(), heading: z.string().max(200).optional(), intro: z.string().max(2000).optional() });

function parseEnabled(raw: unknown): Record<MailTemplateKey, boolean> {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(MAIL_TEMPLATE_KEYS.map((k) => [k, obj[k] !== false])) as Record<MailTemplateKey, boolean>;
}

function parseOverrides(raw: unknown): Partial<Record<MailTemplateKey, MailTemplateOverrides>> {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Partial<Record<MailTemplateKey, MailTemplateOverrides>> = {};
  for (const k of MAIL_TEMPLATE_KEYS) {
    const p = overridesSchema.safeParse(obj[k]);
    if (!p.success) continue;
    const clean: MailTemplateOverrides = {};
    if (p.data.subject?.trim()) clean.subject = p.data.subject.trim();
    if (p.data.heading?.trim()) clean.heading = p.data.heading.trim();
    if (p.data.intro?.trim()) clean.intro = p.data.intro.trim();
    if (Object.keys(clean).length) out[k] = clean;
  }
  return out;
}

export const DEFAULT_SETTINGS: MailSettingsView = {
  googleEmail: null,
  connectedAt: null,
  needsReconnect: false,
  lastError: null,
  fromName: "Allister Eyewear",
  replyTo: null,
  notifyEmails: [],
  enabled: parseEnabled({}),
  overrides: {},
  provider: "gmail",
};

type SettingsRow = { google_email: string | null; connected_at: string | null; needs_reconnect: boolean; last_error: string | null; from_name: string; reply_to: string | null; notify_emails: string[] | null; enabled: unknown; overrides: unknown; provider?: string | null };

async function readSettingsRow(): Promise<SettingsRow | null> {
  const db = createAdminClient();
  const { data, error } = await db.from("mail_settings").select(SAFE_COLS).eq("id", true).maybeSingle();
  if (!error) return data;
  // 42703 = columna inexistente: la migración 0024 (provider) aún no se aplica. Se lee sin ella (Gmail).
  if (error.code === "42703") {
    const again = await db.from("mail_settings").select(BASE_COLS).eq("id", true).maybeSingle();
    if (again.error) console.error("[mail] ajustes", again.error.message);
    return again.data;
  }
  console.error("[mail] ajustes", error.message);
  return null;
}

export async function getMailSettings(): Promise<MailSettingsView> {
  const data = await readSettingsRow();
  if (!data) return DEFAULT_SETTINGS;
  return {
    googleEmail: data.google_email,
    connectedAt: data.connected_at,
    needsReconnect: data.needs_reconnect,
    lastError: data.last_error,
    fromName: data.from_name,
    replyTo: data.reply_to,
    notifyEmails: data.notify_emails ?? [],
    enabled: parseEnabled(data.enabled),
    overrides: parseOverrides(data.overrides),
    provider: data.provider === "klaviyo" ? "klaviyo" : "gmail",
  };
}

/** Refresh token cifrado (solo servidor). */
export async function getEncryptedRefreshToken(): Promise<string | null> {
  const { data } = await createAdminClient().from("mail_settings").select("google_refresh_token_enc").eq("id", true).maybeSingle();
  return data?.google_refresh_token_enc ?? null;
}

export async function markNeedsReconnect(reason: string): Promise<void> {
  await createAdminClient().from("mail_settings").update({ needs_reconnect: true, last_error: reason.slice(0, 500) }).eq("id", true);
}

/** Marca y datos del negocio para las plantillas (desde el CMS: /admin/contenido → Marca y contacto). */
export async function getMailBrand(settings: MailSettingsView): Promise<MailBrand> {
  const siteUrl = publicEnv.siteUrl;
  const { brand, contact, socials } = await getSiteSettings();
  const logo = brand.logo_url.startsWith("/") ? `${siteUrl}${brand.logo_url}` : brand.logo_url;
  return {
    siteUrl,
    logoUrl: logo,
    storeName: brand.name,
    replyTo: settings.replyTo ?? settings.googleEmail,
    whatsapp: contact.whatsapp.replace(/\D/g, "") || null,
    address: contact.address,
    instagramUrl: socials.instagram,
  };
}
