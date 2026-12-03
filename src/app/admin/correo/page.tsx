import { headers } from "next/headers";
import { Badge, Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/format";
import { tokenKeyConfigured } from "@/lib/mail/crypto";
import { CALLBACK_PATH, googleOAuthConfigured, googleRedirectUri } from "@/lib/mail/google";
import { SHOP } from "@/features/site/data";
import { MAIL_TEMPLATE_INFO, MAIL_TEMPLATE_KEYS } from "@/features/mail/keys";
import { getEncryptedRefreshToken, getMailSettings } from "@/features/mail/settings";
import { activeTransportKind } from "@/features/mail/send";
import { defaultTemplateCopy } from "@/features/mail/templates";
import { CopyField, DisconnectGoogleButton, MailProviderForm, MailSenderForm, MailTemplateCard } from "@/features/mail/ui/mail-admin";
import { klaviyoConfig } from "@/lib/klaviyo";
import type { MailLogStatus } from "@/lib/supabase/database.types";

export const metadata = { title: "Notificaciones · Admin" };

const ERRORS: Record<string, string> = {
  config: "Faltan las credenciales de Google (GOOGLE_OAUTH_CLIENT_ID y GOOGLE_OAUTH_CLIENT_SECRET). Sigue los pasos de abajo.",
  llave: "Falta MAIL_TOKEN_KEY en el servidor: sin ella no se puede guardar la conexión de forma segura.",
  estado: "La conexión expiró o no se pudo verificar. Vuelve a intentarlo.",
  cancelado: "Cancelaste la conexión en Google. No se hizo ningún cambio.",
  permiso: "Google no dio permiso para enviar correos. Al conectar, deja marcada la casilla “Enviar correo electrónico en tu nombre”.",
  token: "Google no entregó los datos necesarios. Quita el acceso de la app en myaccount.google.com → Seguridad → Apps de terceros y vuelve a conectar.",
  guardar: "No se pudo guardar la conexión. Intenta de nuevo.",
  google: "Google rechazó la conexión. Revisa que el URI de redirección esté registrado tal cual y vuelve a intentarlo.",
};

const STATUS: Record<MailLogStatus, { label: string; tone: "ok" | "bad" | "neutral" | "info" }> = {
  sent: { label: "Enviado", tone: "ok" },
  failed: { label: "Falló", tone: "bad" },
  skipped: { label: "Omitido", tone: "neutral" },
  sending: { label: "Enviando", tone: "info" },
};

function templateLabel(key: string): string {
  const test = key.startsWith("prueba:");
  const base = test ? key.slice(7) : key;
  const label = base in MAIL_TEMPLATE_INFO ? MAIL_TEMPLATE_INFO[base as keyof typeof MAIL_TEMPLATE_INFO].label : base;
  return test ? `Prueba · ${label}` : label;
}

export default async function MailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const origin = host ? `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}` : null;

  const db = createAdminClient();
  const [settings, enc, { data: log }] = await Promise.all([
    getMailSettings(),
    getEncryptedRefreshToken(),
    db.from("mail_log").select("id, created_at, template_key, order_id, to_email, subject, status, provider, error").order("created_at", { ascending: false }).limit(50),
  ]);
  const orderIds = [...new Set((log ?? []).map((l) => l.order_id).filter((id): id is string => Boolean(id)))];
  const { data: orders } = orderIds.length ? await db.from("orders").select("id, number").in("id", orderIds) : { data: [] };
  const orderNumber = new Map((orders ?? []).map((o) => [o.id, o.number]));

  const oauthReady = googleOAuthConfigured();
  const keyReady = tokenKeyConfigured();
  const connected = Boolean(enc && settings.googleEmail);
  const transport = activeTransportKind(settings, Boolean(enc));
  const redirectUri = googleRedirectUri(origin);
  const prodRedirect = `${SHOP}${CALLBACK_PATH}`;
  const error = typeof sp.error === "string" ? ERRORS[sp.error] ?? ERRORS.google : null;

  return (
    <div className="stack mail">
      <div>
        <h1 className="h2">Notificaciones</h1>
        <p className="muted">Conecta la casilla de Google Workspace de la tienda para enviar los correos de cada pedido desde tu propio dominio, y ajusta qué se envía y con qué texto.</p>
      </div>

      {sp.conectado === "1" && connected ? <Banner tone="success">Listo: los correos de pedidos saldrán desde <strong>{settings.googleEmail}</strong>. Envía una prueba desde cualquier plantilla.</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}

      <section className="aform mconn" aria-labelledby="mconn-title">
        <div className="mconn__head">
          <div>
            <h2 className="h4" id="mconn-title">Cuenta de envío</h2>
            {connected ? (
              <p className="mconn__status">
                <Badge tone={settings.needsReconnect ? "bad" : "ok"}>{settings.needsReconnect ? "Reconectar" : "Conectado"}</Badge>
                <span>
                  Conectado como <strong>{settings.googleEmail}</strong>
                  {settings.connectedAt ? <> desde el {formatDateTime(settings.connectedAt)}</> : null}
                </span>
              </p>
            ) : (
              <p className="mconn__status">
                <Badge tone="warn">Sin conectar</Badge>
                <span>{transport === "resend" ? "Los correos salen por Resend (respaldo) hasta que conectes Google." : "Los correos de pedidos no se están enviando."}</span>
              </p>
            )}
          </div>
          {connected && settings.googleEmail ? (
            <div className="mconn__btns">
              {settings.needsReconnect && oauthReady ? <a className="btn btn--dark" href={`/api/admin/correo/google?cuenta=${encodeURIComponent(settings.googleEmail)}`}><span>Reconectar</span></a> : null}
              <DisconnectGoogleButton email={settings.googleEmail} />
            </div>
          ) : oauthReady && keyReady ? (
            <a className="btn btn--dark mconn__connect" href="/api/admin/correo/google">
              <span>Conectar con Google</span>
            </a>
          ) : null}
        </div>

        {connected && settings.needsReconnect ? (
          <Banner tone="error">Google dejó de aceptar la conexión{settings.lastError ? `: ${settings.lastError}` : "."} Mientras tanto {transport === "resend" ? "se usa Resend como respaldo" : "no salen correos"}. Vuelve a conectar la cuenta.</Banner>
        ) : null}
        {!keyReady ? <Banner tone="warn">Falta <code>MAIL_TOKEN_KEY</code> en el servidor (32 bytes en base64). Sin ella no se puede guardar la conexión.</Banner> : null}

        {!oauthReady ? (
          <div className="msetup">
            <h3 className="h4">Configurar Google (una sola vez)</h3>
            <p className="muted">En la consola de Google Cloud, con el proyecto <strong>allister</strong> seleccionado y una cuenta administradora de allister-eyewear.com:</p>
            <ol className="msetup__steps">
              <li><strong>Activa la Gmail API:</strong> APIs y servicios → Biblioteca → “Gmail API” → Habilitar.</li>
              <li><strong>Pantalla de consentimiento OAuth:</strong> tipo de usuario <strong>Interno</strong> (solo cuentas de allister-eyewear.com, sin revisión de Google). Nombre de la app “Allister Eyewear”, correo de asistencia del dominio. En permisos agrega <code>gmail.send</code>, <code>openid</code> y <code>email</code>.</li>
              <li><strong>Credenciales → Crear credenciales → ID de cliente de OAuth</strong>, tipo <strong>Aplicación web</strong>. En “URI de redireccionamiento autorizados” pega exactamente:
                <CopyField value={redirectUri} label="URI de redirección de este entorno" />
                {redirectUri !== prodRedirect ? <><span className="msetup__also">y también el de producción:</span><CopyField value={prodRedirect} label="URI de redirección de producción" /></> : null}
              </li>
              <li>Copia el <strong>ID de cliente</strong> y el <strong>secreto</strong> a las variables <code>GOOGLE_OAUTH_CLIENT_ID</code> y <code>GOOGLE_OAUTH_CLIENT_SECRET</code> (en Vercel: Settings → Environment Variables) y vuelve a desplegar.</li>
              <li>Vuelve a esta página y pulsa <strong>Conectar con Google</strong> con la casilla que enviará los correos (p. ej. pedidos@allister-eyewear.com).</li>
            </ol>
          </div>
        ) : !connected ? (
          <div className="msetup msetup--compact">
            <p className="muted">Al conectar, Google pedirá permiso solo para <strong>enviar</strong> correos en tu nombre; la tienda no puede leer tu bandeja. URI de redirección registrado:</p>
            <CopyField value={redirectUri} label="URI de redirección" />
          </div>
        ) : null}
      </section>

      <MailProviderForm provider={settings.provider} klaviyoReady={Boolean(klaviyoConfig())} />

      <MailSenderForm fromName={settings.fromName} replyTo={settings.replyTo} notifyEmails={settings.notifyEmails} placeholderReply={settings.googleEmail ?? "contacto@allister-eyewear.com"} />

      <section className="stack mtpls" aria-labelledby="mtpls-title">
        <div>
          <h2 className="h3" id="mtpls-title">Plantillas</h2>
          <p className="muted">Apaga las que no quieras enviar. Los textos admiten <code>{"{numero}"}</code> y <code>{"{nombre}"}</code>.</p>
        </div>
        {MAIL_TEMPLATE_KEYS.map((k) => (
          <MailTemplateCard
            key={k}
            templateKey={k}
            label={MAIL_TEMPLATE_INFO[k].label}
            when={MAIL_TEMPLATE_INFO[k].when}
            audience={MAIL_TEMPLATE_INFO[k].audience}
            enabled={settings.enabled[k]}
            defaults={defaultTemplateCopy[k]}
            overrides={settings.overrides[k]}
            testTo={me.email}
          />
        ))}
      </section>

      <section className="stack" aria-labelledby="mlog-title">
        <div>
          <h2 className="h3" id="mlog-title">Últimos envíos</h2>
          <p className="muted">Los 50 más recientes. Cada correo de pedido se envía una sola vez.</p>
        </div>
        <div className="atable-wrap"><table className="atable mlog">
          <thead><tr><th>Fecha</th><th>Plantilla</th><th>Pedido</th><th>Para</th><th>Estado</th></tr></thead>
          <tbody>
            {(log ?? []).map((l) => (
              <tr key={l.id}>
                <td className="nowrap">{formatDateTime(l.created_at)}</td>
                <td>{templateLabel(l.template_key)}{l.subject ? <><br /><small className="mlog__subject">{l.subject}</small></> : null}</td>
                <td className="nowrap">{l.order_id ? <a className="link-underline" href={`/admin/pedidos/${l.order_id}`}>#{orderNumber.get(l.order_id) ?? "—"}</a> : "—"}</td>
                <td className="mlog__to">{l.to_email || "—"}</td>
                <td>
                  <Badge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</Badge>
                  {l.provider === "resend" ? <small className="mlog__via"> vía Resend</small> : null}
                  {l.provider === "klaviyo" ? <small className="mlog__via"> vía Klaviyo</small> : null}
                  {l.error ? <small className="mlog__err">{l.error}</small> : null}
                </td>
              </tr>
            ))}
            {!log?.length ? <tr><td colSpan={5} className="atable__empty">Aún no hay envíos registrados.</td></tr> : null}
          </tbody>
        </table></div>
      </section>
    </div>
  );
}
