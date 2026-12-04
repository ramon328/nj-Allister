import Link from "next/link";
import { headers } from "next/headers";
import { Badge, Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { publicEnv } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { googleRedirectUri } from "@/lib/mail/google";
import { FEED_PATH, GOOGLE_CALLBACK_PATH, MerchantError, MERCHANT_SCOPE, type MerchantAccount, type MerchantDataSource } from "@/lib/google/merchant";
import { cachedDataSources, cachedMerchantAccounts, cachedMerchantStatus, getGoogleConnection, googleConfigured, googleErrorMessage, googleKeyReady, type GoogleConnection } from "@/features/google/server";
import { CreateFeedButton, DisconnectGoogleButton, FetchNowButton, MerchantPicker, RegisterProjectButton } from "@/features/google/ui/google-admin";
import { int, Kpi, metaStyles as s } from "@/features/meta/ui/meta-shell";

export const metadata = { title: "Google · Canales · Admin" };

const ERRORS: Record<string, string> = {
  config: "Falta configurar el cliente OAuth de Google en el servidor (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET).",
  llave: "Falta GOOGLE_TOKEN_KEY (o MAIL_TOKEN_KEY) en el servidor: sin ella no se puede guardar la conexión de forma segura.",
  estado: "La conexión expiró o no se pudo verificar. Vuelve a intentarlo.",
  cancelado: "Cancelaste la conexión en Google. No se hizo ningún cambio.",
  permiso: "No aceptaste el permiso de Merchant Center. Vuelve a conectar y deja marcada la casilla.",
  token: "Google no entregó los datos necesarios. Vuelve a intentarlo.",
  guardar: "No se pudo guardar la conexión. Intenta de nuevo.",
  google: "Google rechazó la conexión. Revisa que el URI de redirección esté autorizado en el cliente OAuth de Google Cloud.",
};

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Google Merchant Center: conexión OAuth, cuenta, feed de productos y estado de aprobación. */
export default async function GooglePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const origin = host ? `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}` : null;

  const { conn, loadError } = await getGoogleConnection();
  const connected = Boolean(conn?.hasToken && conn.email);
  const error = one(sp.error) ? ERRORS[one(sp.error) as string] ?? ERRORS.google : null;

  return (
    <div className="stack">
      <div>
        <p><Link href="/admin/canales" className="link-underline">← Canales</Link></p>
        <h1 className="h2">Google</h1>
        <p className="muted">Productos de la tienda en Google (Shopping, fichas gratuitas y anuncios) con Merchant Center. El catálogo se actualiza solo todos los días.</p>
      </div>

      {one(sp.conectado) === "1" && connected ? <Banner tone="success">Listo: Google conectado como <strong>{conn?.email}</strong>. Ahora elige la cuenta de Merchant Center.</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {loadError ? <Banner tone="error">No se pudo leer la conexión. Revisa que la migración 0026 esté aplicada.</Banner> : null}

      <ConnectionCard conn={conn} connected={connected} redirectUri={googleRedirectUri(origin, GOOGLE_CALLBACK_PATH)} />

      {connected && conn && !conn.needs_reconnect ? <MerchantSection conn={conn} /> : null}
    </div>
  );
}

function ConnectionCard({ conn, connected, redirectUri }: { conn: GoogleConnection | null; connected: boolean; redirectUri: string }) {
  const configured = googleConfigured();
  const keyReady = googleKeyReady();
  const canConnect = configured && keyReady;
  const needsReconnect = Boolean(conn?.needs_reconnect);
  const missingScope = connected && !conn?.granted_scopes.includes(MERCHANT_SCOPE);
  return (
    <section className="aform stack" aria-labelledby="g-conn">
      <div className={s.channelHead}>
        <div>
          <h2 className="h4" id="g-conn">Conexión</h2>
          {connected && conn ? (
            <p>
              <Badge tone={needsReconnect ? "bad" : "ok"}>{needsReconnect ? "Reconectar" : "Conectado"}</Badge> Conectado como <strong>{conn.email}</strong>
              {conn.connected_at ? <small className="muted"> · desde {formatDateTime(conn.connected_at)}{conn.connected_by ? ` por ${conn.connected_by}` : ""}</small> : null}
            </p>
          ) : (
            <p><Badge tone="warn">Sin conectar</Badge> La tienda aún no está conectada a Google.</p>
          )}
        </div>
        <div className={s.row}>
          {(!connected || needsReconnect || missingScope) && canConnect ? (
            <a className="btn btn--dark" href="/api/admin/google/conectar"><span>{connected ? "Reconectar" : "Conectar con Google"}</span></a>
          ) : null}
          {!canConnect && !connected ? <button type="button" className="btn btn--dark" disabled aria-describedby="g-missing"><span>Conectar con Google</span></button> : null}
          {connected && conn ? <DisconnectGoogleButton email={conn.email ?? "Google"} /> : null}
        </div>
      </div>
      {!configured ? <div id="g-missing"><Banner tone="warn">Faltan <code>GOOGLE_OAUTH_CLIENT_ID</code> y <code>GOOGLE_OAUTH_CLIENT_SECRET</code> en el servidor (los mismos del correo).</Banner></div> : null}
      {!keyReady ? <Banner tone="warn">Falta <code>GOOGLE_TOKEN_KEY</code> (o <code>MAIL_TOKEN_KEY</code>), 32 bytes en base64, para guardar el token cifrado.</Banner> : null}
      {needsReconnect ? <Banner tone="error">Google dejó de aceptar la conexión{conn?.last_error ? `: ${conn.last_error}` : "."} Pulsa “Reconectar”.</Banner> : null}
      <details className="techinfo">
        <summary>Detalles técnicos (para soporte)</summary>
        <ul className="internal-notes">
          <li>Usa el mismo cliente OAuth que el correo. URI de redirección de este entorno (debe estar en Google Cloud → Credenciales → el cliente → “URIs de redireccionamiento autorizados”): <code>{redirectUri}</code></li>
          <li>En el mismo proyecto de Google Cloud debe estar habilitada la <strong>Merchant API</strong> (APIs y servicios → Biblioteca).</li>
          <li>Permiso pedido: <code>{MERCHANT_SCOPE}</code>. Quien conecta debe ser administrador de la cuenta de Merchant Center.</li>
        </ul>
      </details>
    </section>
  );
}

async function MerchantSection({ conn }: { conn: GoogleConnection }) {
  let accounts: MerchantAccount[];
  try {
    accounts = await cachedMerchantAccounts();
  } catch (e) {
    if (!(e instanceof MerchantError && e.code === "not_registered")) return <Banner tone="error">{googleErrorMessage(e)}</Banner>;
    // Sin registrar, Google tampoco deja listar cuentas: el ID se escribe a mano.
    return (
      <section className="aform stack" aria-labelledby="g-reg">
        <h2 className="h4" id="g-reg">Paso único: registrar el proyecto</h2>
        <p className="muted">Google exige registrar una vez el proyecto de Google Cloud de la tienda en la cuenta de Merchant Center antes de usar la API. Quedará <strong>{conn.email}</strong> como contacto técnico. La cuenta debe tener el sitio verificado.</p>
        <RegisterProjectButton merchantId={conn.merchant_id ?? undefined} />
      </section>
    );
  }
  if (!conn.merchant_id) return <MerchantPicker accounts={accounts} initial={{ merchant_id: "", datasource_id: "" }} dataSources={[]} />;

  const feedUrl = `${publicEnv.siteUrl}${FEED_PATH}`;
  let dataSources: MerchantDataSource[] = [];
  let notRegistered = false;
  let dsError: string | null = null;
  try {
    dataSources = await cachedDataSources(conn.merchant_id);
  } catch (e) {
    if (e instanceof MerchantError && e.code === "not_registered") notRegistered = true;
    else dsError = googleErrorMessage(e);
  }

  return (
    <>
      <section className="stack" aria-labelledby="g-account">
        <h2 className="h4" id="g-account">Merchant Center</h2>
        <ul className="internal-notes">
          <li>Cuenta: <strong>{conn.merchant_name}</strong> <small className="muted">({conn.merchant_id})</small> · <a href={`https://merchants.google.com/mc/overview?a=${conn.merchant_id}`} target="_blank" rel="noreferrer">Abrir Merchant Center</a></li>
          <li>Catálogo: {conn.datasource_id ? <strong>{conn.datasource_name}</strong> : "sin conectar"}</li>
        </ul>
        <details>
          <summary>Cambiar cuenta</summary>
          <MerchantPicker accounts={accounts} initial={{ merchant_id: conn.merchant_id, datasource_id: conn.datasource_id ?? "" }} dataSources={dataSources} />
        </details>
      </section>

      {notRegistered ? (
        <section className="aform stack" aria-labelledby="g-reg">
          <h2 className="h4" id="g-reg">Paso único: registrar el proyecto</h2>
          <p className="muted">Google exige registrar una vez el proyecto de Google Cloud de la tienda en la cuenta de Merchant Center antes de usar la API. Quedará <strong>{conn.email}</strong> como contacto técnico. La cuenta debe tener el sitio verificado.</p>
          <RegisterProjectButton merchantId={conn.merchant_id} />
        </section>
      ) : dsError ? (
        <Banner tone="error">{dsError}</Banner>
      ) : !conn.datasource_id ? (
        <section className="aform stack" aria-labelledby="g-feed">
          <h2 className="h4" id="g-feed">Conectar el catálogo</h2>
          <CreateFeedButton feedUrl={feedUrl} />
        </section>
      ) : (
        <StatusSection merchantId={conn.merchant_id} dataSourceId={conn.datasource_id} />
      )}
    </>
  );
}

const UPLOAD_STATE: Record<string, string> = { SUCCEEDED: "Procesada", FAILED: "Falló", IN_PROGRESS: "Procesando" };

async function StatusSection({ merchantId, dataSourceId }: { merchantId: string; dataSourceId: string }) {
  let status: Awaited<ReturnType<typeof cachedMerchantStatus>>;
  try {
    status = await cachedMerchantStatus(merchantId, dataSourceId);
  } catch (e) {
    return <Banner tone="error">{googleErrorMessage(e)}</Banner>;
  }
  const { counts, upload } = status;
  return (
    <section className="stack" aria-labelledby="g-status">
      <div className={s.channelHead}>
        <h2 className="h4" id="g-status">Estado de los productos en Google (Chile)</h2>
        <FetchNowButton />
      </div>
      <div className={s.grid}>
        <Kpi label="Aprobados" value={int(counts.active)} />
        <Kpi label="En revisión" value={int(counts.pending)} />
        <Kpi label="Rechazados" value={int(counts.disapproved)} />
        <Kpi label="Por vencer" value={int(counts.expiring)} />
      </div>
      {upload ? (
        <p className="muted">
          Última descarga del catálogo: {upload.uploadTime ? formatDateTime(upload.uploadTime) : "—"} · {UPLOAD_STATE[upload.state] ?? upload.state} · {int(upload.itemsTotal)} productos ({int(upload.itemsCreated)} nuevos, {int(upload.itemsUpdated)} actualizados)
        </p>
      ) : (
        <p className="muted">Google aún no descarga el catálogo. Pulsa “Actualizar ahora” o espera a la descarga diaria.</p>
      )}
      {upload?.issues.length ? (
        <details>
          <summary>Avisos de la última descarga ({upload.issues.length})</summary>
          <ul className="internal-notes">
            {upload.issues.map((i, n) => <li key={n}><strong>{i.title}</strong> · {int(i.count)} {i.severity === "ERROR" ? <Badge tone="bad">Error</Badge> : <Badge tone="warn">Aviso</Badge>}<br /><small className="muted">{i.description}</small></li>)}
          </ul>
        </details>
      ) : null}
      {counts.issues.length ? (
        <div className="stack">
          <h3 className="h4">Problemas más frecuentes</h3>
          <ul className="internal-notes">
            {counts.issues.map((i, n) => (
              <li key={n}>
                <strong>{i.description}</strong> · {int(i.count)} producto{i.count === 1 ? "" : "s"} {i.severity === "DISAPPROVED" ? <Badge tone="bad">Rechaza</Badge> : <Badge tone="warn">Limita</Badge>}
                {i.detail ? <><br /><small className="muted">{i.detail}</small></> : null}
                {i.documentation ? <> <a href={i.documentation} target="_blank" rel="noreferrer">Cómo arreglarlo</a></> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
