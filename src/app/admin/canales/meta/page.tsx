import Link from "next/link";
import { headers } from "next/headers";
import { Badge, Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { formatCLP, formatDate, formatDateTime } from "@/lib/format";
import { DEFAULT_META_SCOPES, PUBLISH_SCOPES } from "@/lib/meta/graph";
import type { MetaAssets, MetaPixel } from "@/lib/meta/api";
import { cachedAdInsights, cachedAssets, cachedIgOverview, cachedPixels, getMetaConnection, metaErrorMessage, metaRedirectUri, metaSetup, storeRevenue, type MetaConnection } from "@/features/meta/server";
import { AssetPicker, DisconnectMetaButton } from "@/features/meta/ui/meta-admin";
import { int, Kpi, MetaTabs, metaStyles as s, money, pct, roas } from "@/features/meta/ui/meta-shell";

export const metadata = { title: "Meta · Canales · Admin" };

const ERRORS: Record<string, string> = {
  config: "Falta configurar la app de Meta en el servidor (META_APP_ID / META_APP_SECRET).",
  llave: "Falta META_TOKEN_KEY (o MAIL_TOKEN_KEY) en el servidor: sin ella no se puede guardar la conexión de forma segura.",
  estado: "La conexión expiró o no se pudo verificar. Vuelve a intentarlo.",
  cancelado: "Cancelaste la conexión en Facebook. No se hizo ningún cambio.",
  token: "Meta no entregó los datos necesarios. Vuelve a intentarlo.",
  guardar: "No se pudo guardar la conexión. Intenta de nuevo.",
  meta: "Meta rechazó la conexión. Revisa que el URI de redirección esté en “URI de redireccionamiento de OAuth válidos” y que tu usuario sea administrador o evaluador de la app.",
};

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function MetaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const tab = one(sp.tab) === "instagram" ? "instagram" : "anuncios";
  const days = one(sp.dias) === "7" ? 7 : 30;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const origin = host ? `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}` : null;

  const setup = metaSetup();
  const { conn, loadError } = await getMetaConnection();
  const connected = Boolean(conn?.hasToken && conn.fb_user_id);
  const error = one(sp.error) ? ERRORS[one(sp.error) as string] ?? ERRORS.meta : null;
  const redirectUri = metaRedirectUri(origin);

  return (
    <div className="stack">
      <div>
        <p><Link href="/admin/canales" className="link-underline">← Canales</Link></p>
        <h1 className="h2">Meta</h1>
        <p className="muted">Anuncios de Facebook e Instagram, estadísticas del perfil de Instagram y publicación de productos, con la app de Meta de la tienda.</p>
      </div>

      {one(sp.conectado) === "1" && connected ? <Banner tone="success">Listo: Meta conectado como <strong>{conn?.fb_user_name}</strong>. Ahora elige los activos de Allister.</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {loadError ? <Banner tone="error">No se pudo leer la conexión. Revisa que la migración 0015 esté aplicada.</Banner> : null}

      <ConnectionCard conn={conn} connected={connected} setup={setup} redirectUri={redirectUri} />

      {connected && conn ? (
        <>
          <AssetsSection conn={conn} />
          <MetaTabs current={tab} />
          {tab === "anuncios" ? <AdsPanel conn={conn} days={days} /> : <InstagramPanel conn={conn} />}
        </>
      ) : null}
    </div>
  );
}

/** Vencimiento del token (fuera del componente: depende de la hora actual). */
function expiryState(iso: string | null): { expires: Date | null; expired: boolean; soon: boolean } {
  if (!iso) return { expires: null, expired: false, soon: false };
  const expires = new Date(iso);
  const left = expires.getTime() - Date.now();
  return { expires, expired: left < 0, soon: left < 7 * 86_400_000 };
}

function ConnectionCard({ conn, connected, setup, redirectUri }: { conn: MetaConnection | null; connected: boolean; setup: ReturnType<typeof metaSetup>; redirectUri: string }) {
  const canConnect = Boolean(setup.cfg && setup.keyReady);
  const { expires, expired, soon } = expiryState(conn?.token_expires_at ?? null);
  const needsReconnect = Boolean(conn?.needs_reconnect || expired);
  const missingScopes = connected ? DEFAULT_META_SCOPES.filter((sc) => !conn?.granted_scopes.includes(sc) && !(sc === "instagram_content_publish" && conn?.granted_scopes.some((g) => (PUBLISH_SCOPES as readonly string[]).includes(g)))) : [];

  return (
    <section className="aform stack" aria-labelledby="meta-conn">
      <div className={s.channelHead}>
        <div>
          <h2 className="h4" id="meta-conn">Conexión</h2>
          {connected && conn ? (
            <p>
              <Badge tone={needsReconnect ? "bad" : soon ? "warn" : "ok"}>{needsReconnect ? "Reconectar" : "Conectado"}</Badge>{" "}
              Conectado como <strong>{conn.fb_user_name}</strong>
              {expires ? <> · {expired ? "expiró" : "expira"} el {formatDate(expires.toISOString())}</> : null}
              {conn.connected_at ? <small className="muted"> · desde {formatDateTime(conn.connected_at)}{conn.connected_by ? ` por ${conn.connected_by}` : ""}</small> : null}
            </p>
          ) : (
            <p><Badge tone="warn">Sin conectar</Badge> La tienda aún no está conectada a Meta.</p>
          )}
        </div>
        <div className={s.row}>
          {(!connected || needsReconnect || soon) && canConnect ? (
            <a className="btn btn--dark" href="/api/admin/meta/conectar"><span>{connected ? "Reconectar" : "Conectar con Meta"}</span></a>
          ) : null}
          {!canConnect && !connected ? (
            <button type="button" className="btn btn--dark" disabled aria-describedby="meta-missing"><span>Conectar con Meta</span></button>
          ) : null}
          {connected && conn ? <DisconnectMetaButton name={conn.fb_user_name ?? "Meta"} /> : null}
        </div>
      </div>

      {setup.missing.length ? (
        <div id="meta-missing">
          <Banner tone="warn">Falta {setup.missing.join(" y ")} en el servidor. Cópialo desde developers.facebook.com → app “EmiBrok” → Configuración → Básica (“Clave secreta de la app”) a <code>.env.local</code> y a Vercel (Settings → Environment Variables), y vuelve a desplegar.</Banner>
        </div>
      ) : null}
      {!setup.keyReady ? <Banner tone="warn">Falta <code>META_TOKEN_KEY</code> (o <code>MAIL_TOKEN_KEY</code>), 32 bytes en base64, para guardar el token cifrado.</Banner> : null}
      {connected && conn?.needs_reconnect ? <Banner tone="error">Meta dejó de aceptar la conexión{conn.last_error ? `: ${conn.last_error}` : "."} Pulsa “Reconectar”.</Banner> : null}
      {connected && soon && !needsReconnect ? <Banner tone="warn">El acceso vence pronto. Pulsa “Reconectar” para renovarlo 60 días más.</Banner> : null}

      {connected && conn ? (
        <details>
          <summary>Permisos concedidos ({conn.granted_scopes.length})</summary>
          <p><small>{conn.granted_scopes.join(", ") || "—"}</small></p>
          {missingScopes.length ? <Banner tone="warn">Faltan: {missingScopes.join(", ")}. Reconecta y acepta todos los permisos.</Banner> : null}
        </details>
      ) : (
        <details className="techinfo">
          <summary>Detalles técnicos (para soporte)</summary>
          {canConnect ? (
            <p>
              La app de Meta está en modo desarrollo: solo pueden conectar las cuentas de Facebook con rol en la app. Si Facebook muestra
              “Función no disponible” o “App no activa”, conecta con la cuenta de quien administra la integración; esa cuenta debe tener
              acceso a la página, al Instagram y a la cuenta publicitaria de Allister (Meta Business Suite → Configuración → Personas).
            </p>
          ) : null}
          <p>URI de redirección de este entorno (debe estar en Facebook Login → “URI de redireccionamiento de OAuth válidos”): <code>{redirectUri}</code></p>
        </details>
      )}
    </section>
  );
}

async function AssetsSection({ conn }: { conn: MetaConnection }) {
  let assets: MetaAssets;
  let pixels: MetaPixel[] = [];
  try {
    assets = await cachedAssets();
    if (conn.ad_account_id) pixels = await cachedPixels(conn.ad_account_id).catch(() => []);
  } catch (e) {
    return <Banner tone="error">{metaErrorMessage(e)}</Banner>;
  }
  const chosen = Boolean(conn.ad_account_id || conn.page_id);
  const picker = (
    <AssetPicker
      assets={assets}
      initialPixels={pixels}
      initial={{ business_id: conn.business_id ?? "", ad_account_id: conn.ad_account_id ?? "", page_id: conn.page_id ?? "", pixel_id: conn.pixel_id ?? "" }}
    />
  );
  if (!chosen) return picker;
  return (
    <section className="stack" aria-labelledby="meta-assets">
      <h2 className="h4" id="meta-assets">Activos de Allister</h2>
      <ul className="internal-notes">
        <li>Cuenta publicitaria: {conn.ad_account_name ? <strong>{conn.ad_account_name}</strong> : "—"} {conn.ad_account_id ? <small className="muted">({conn.ad_account_id} · {conn.ad_account_currency})</small> : null}</li>
        <li>Página: {conn.page_name ? <strong>{conn.page_name}</strong> : "—"}</li>
        <li>Instagram: {conn.ig_username ? <strong>@{conn.ig_username}</strong> : "— (la página elegida no tiene Instagram vinculado)"}</li>
        <li>Pixel: {conn.pixel_id ? <><strong>{conn.pixel_name}</strong> <small className="muted">({conn.pixel_id})</small></> : "—"}</li>
        {conn.business_name ? <li>Portafolio: {conn.business_name}</li> : null}
      </ul>
      <details>
        <summary>Cambiar activos</summary>
        {picker}
      </details>
    </section>
  );
}

async function AdsPanel({ conn, days }: { conn: MetaConnection; days: 7 | 30 }) {
  if (!conn.ad_account_id) return <Banner tone="info">Elige la cuenta publicitaria de Allister para ver los anuncios.</Banner>;
  let data: Awaited<ReturnType<typeof cachedAdInsights>>;
  try {
    data = await cachedAdInsights(conn.ad_account_id, days);
  } catch (e) {
    return <Banner tone="error">{metaErrorMessage(e)}</Banner>;
  }
  const store = await storeRevenue(data.range);
  const cur = conn.ad_account_currency;
  const t = data.total;
  const sameCurrency = !cur || cur === "CLP";
  return (
    <section className="stack" aria-labelledby="ads-h">
      <div className={s.channelHead}>
        <h2 className="h4" id="ads-h">Anuncios · últimos {days} días <small className="muted">({data.range.since} → {data.range.until})</small></h2>
        <div className={s.row}>
          <Link href="/admin/canales/meta?dias=7" aria-current={days === 7 ? "page" : undefined} className={days === 7 ? "btn btn--dark btn--sm" : "btn btn--ghost btn--sm"}><span>7 días</span></Link>
          <Link href="/admin/canales/meta?dias=30" aria-current={days === 30 ? "page" : undefined} className={days === 30 ? "btn btn--dark btn--sm" : "btn btn--ghost btn--sm"}><span>30 días</span></Link>
        </div>
      </div>
      <div className={s.grid}>
        <Kpi label="Inversión" value={money(t.spend, cur)} />
        <Kpi label="Impresiones" value={int(t.impressions)} />
        <Kpi label="Clics" value={int(t.clicks)} hint={`CTR ${pct(t.ctr)}`} />
        <Kpi label="Compras (según Meta)" value={int(t.purchases)} hint={money(t.purchaseValue, cur)} />
        <Kpi label="ROAS (según Meta)" value={roas(t.roas)} />
        <Kpi label="Ventas reales de la tienda" value={formatCLP(store.revenue)} hint={`${store.orders} pedidos pagados`} />
        <Kpi label="ROAS real (ventas / inversión)" value={sameCurrency && t.spend > 0 ? roas(store.revenue / t.spend) : "—"} hint={sameCurrency ? "Todas las ventas, no solo las de anuncios" : `La cuenta usa ${cur}`} />
      </div>
      <p className="muted"><small>Meta atribuye compras con su ventana (clic 7 días / vista 1 día), así que puede contar distinto que la tienda. Datos con hasta 5 minutos de retraso.</small></p>

      <h3 className="h4">Campañas con más inversión</h3>
      {data.campaigns.length ? (
        <div style={{ overflowX: "auto" }}>
          <table className={s.table}>
            <thead>
              <tr><th>Campaña</th><th className="num">Inversión</th><th className="num">Impresiones</th><th className="num">Clics</th><th className="num">CTR</th><th className="num">Compras</th><th className="num">ROAS</th></tr>
            </thead>
            <tbody>
              {data.campaigns.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td className="num">{money(c.spend, cur)}</td>
                  <td className="num">{int(c.impressions)}</td>
                  <td className="num">{int(c.clicks)}</td>
                  <td className="num">{pct(c.ctr)}</td>
                  <td className="num">{int(c.purchases)}</td>
                  <td className="num">{roas(c.roas)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Sin campañas con gasto en este período.</p>
      )}
    </section>
  );
}

async function InstagramPanel({ conn }: { conn: MetaConnection }) {
  if (!conn.ig_user_id) return <Banner tone="info">Elige la página de Facebook que tiene vinculado el Instagram de Allister.</Banner>;
  let ig: Awaited<ReturnType<typeof cachedIgOverview>>;
  try {
    ig = await cachedIgOverview(conn.ig_user_id);
  } catch (e) {
    return <Banner tone="error">{metaErrorMessage(e)}</Banner>;
  }
  const na = (n: number | null) => (n === null ? "—" : int(n));
  return (
    <section className="stack" aria-labelledby="ig-h">
      <h2 className="h4" id="ig-h">Instagram · @{ig.username}</h2>
      <div className={s.grid}>
        <Kpi label="Seguidores" value={int(ig.followers)} />
        <Kpi label="Publicaciones" value={int(ig.mediaCount)} />
        <Kpi label={`Alcance · ${ig.insights.days} días`} value={na(ig.insights.reach)} />
        <Kpi label={`Visualizaciones · ${ig.insights.days} días`} value={na(ig.insights.views)} />
        <Kpi label={`Visitas al perfil · ${ig.insights.days} días`} value={na(ig.insights.profileViews)} />
      </div>
      {ig.insights.reach === null && ig.insights.views === null ? <p className="muted"><small>Las métricas de alcance necesitan el permiso instagram_manage_insights; si falta, reconecta.</small></p> : null}
      <h3 className="h4">Últimas publicaciones</h3>
      {ig.media.length ? (
        <div className={s.media}>
          {ig.media.map((m) => (
            <figure key={m.id}>
              <a href={m.permalink ?? "#"} target="_blank" rel="noreferrer">
                {m.thumb ? <img src={m.thumb} alt={m.caption.slice(0, 80) || "Publicación de Instagram"} loading="lazy" referrerPolicy="no-referrer" /> : <div className={s.kpi}>Sin vista previa</div>}
              </a>
              <figcaption>
                <small>{int(m.likes)} me gusta · {int(m.comments)} coment.{m.reach !== null && m.reach !== undefined ? ` · alcance ${int(m.reach)}` : ""}</small>
                {m.timestamp ? <><br /><small className="muted">{formatDate(m.timestamp)}</small></> : null}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <p className="muted">Aún no hay publicaciones.</p>
      )}
    </section>
  );
}
