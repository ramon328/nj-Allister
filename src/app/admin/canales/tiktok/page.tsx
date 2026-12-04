import type { ReactNode } from "react";
import Link from "next/link";
import { Badge, Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { formatCLP } from "@/lib/format";
import { publicEnv } from "@/lib/env";
import { TIKTOK_CALLBACK_PATH } from "@/features/tiktok/api";
import { cachedAccountOverview, cachedAdsReport, cachedAdvertisers, getTikTokConnection, storeRevenue, tiktokErrorMessage, tiktokSetup, type AccountOverview, type AdsReport, type TikTokConnection } from "@/features/tiktok/server";
import { AdvertiserPicker, DisconnectTikTokButton, RefreshTikTokButton } from "@/features/tiktok/ui/tiktok-controls";

export const metadata = { title: "TikTok · Canales · Admin" };

type SP = { tab?: string; dias?: string; conectado?: string; error?: string; auto?: string };

const ERRORS: Record<string, string> = {
  config: "Falta configurar la app de TikTok (TIKTOK_APP_ID y TIKTOK_APP_SECRET).",
  llave: "Falta la llave de cifrado (TIKTOK_TOKEN_KEY o MAIL_TOKEN_KEY) para guardar el token.",
  estado: "La autorización expiró o no coincide. Vuelve a intentarlo.",
  cancelado: "Se canceló la autorización en TikTok.",
  token: "TikTok no entregó un token válido. Vuelve a intentarlo.",
  guardar: "No se pudo guardar la conexión. Revisa que la migración 0016 esté aplicada.",
  tiktok: "TikTok rechazó la autorización. Revisa la app en business-api.tiktok.com (redirect URI y permisos).",
};

const nf = new Intl.NumberFormat("es-CL");
const fmtNum = (n: number) => nf.format(Math.round(n));
function fmtMoney(n: number, currency: string | null): string {
  if (!currency || currency === "CLP") return formatCLP(Math.round(n));
  try {
    return new Intl.NumberFormat("es-CL", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${nf.format(n)} ${currency}`;
  }
}

/** TikTok: anuncios (Marketing API) y estadísticas del perfil (cuenta de TikTok Business). */
export default async function TikTokChannelPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  const sp = await searchParams;
  const tab = sp.tab === "perfil" ? "perfil" : "ads";
  const days = sp.dias === "30" ? 30 : 7;
  const setup = tiktokSetup();
  const ready = Boolean(setup.cfg) && setup.keyReady;
  const { conn, loadError } = ready ? await getTikTokConnection() : { conn: null, loadError: false };
  const qs = (p: Partial<SP>) => `/admin/canales/tiktok?${new URLSearchParams({ tab, dias: String(days), ...p })}`;

  return (
    <div className="stack">
      <div>
        <p className="muted">
          <Link href="/admin/canales">← Canales y seguimiento</Link>
        </p>
        <h1 className="h2">TikTok</h1>
        <p className="muted">Gasto y resultados de TikTok Ads comparados con las ventas reales de la tienda, y estadísticas del perfil de TikTok.</p>
      </div>

      {sp.conectado === "ads" ? <Banner tone="success">Cuenta publicitaria de TikTok conectada.{sp.auto ? "" : " Elige la cuenta que quieres ver."}</Banner> : null}
      {sp.conectado === "cuenta" ? <Banner tone="success">Cuenta de TikTok conectada.</Banner> : null}
      {sp.error && ERRORS[sp.error] ? <Banner tone="error">{ERRORS[sp.error]}</Banner> : null}
      {loadError ? <Banner tone="error">No se pudo leer la conexión. Revisa que la migración 0016 esté aplicada.</Banner> : null}

      {!ready ? (
        <>
          <Banner tone="info">TikTok todavía no está activado en la tienda. Lo activa soporte técnico una sola vez; después aquí podrás conectar tu cuenta con un botón y ver tus anuncios y videos.</Banner>
          <details className="techinfo">
            <summary>Detalles técnicos (para soporte)</summary>
            <SetupChecklist missing={setup.missing} keyReady={setup.keyReady} scopes={setup.accountScopes} />
          </details>
        </>
      ) : null}

      {ready ? (
        <>
          <nav className="chips" aria-label="Secciones de TikTok">
            <Link href={qs({ tab: "ads" })} className={`chip chip--sm ${tab === "ads" ? "is-on" : ""}`} aria-current={tab === "ads" ? "page" : undefined}>
              TikTok Ads
            </Link>
            <Link href={qs({ tab: "perfil" })} className={`chip chip--sm ${tab === "perfil" ? "is-on" : ""}`} aria-current={tab === "perfil" ? "page" : undefined}>
              Perfil de TikTok
            </Link>
            <span className="chip chip--sm chip--ghost">Periodo:</span>
            {[7, 30].map((d) => (
              <Link key={d} href={qs({ dias: String(d) })} className={`chip chip--sm ${days === d ? "is-on" : ""}`}>
                {d} días
              </Link>
            ))}
            <RefreshTikTokButton />
          </nav>
          {tab === "ads" ? <AdsTab conn={conn} days={days} /> : <ProfileTab conn={conn} days={days} />}
          <details className="techinfo">
            <summary>Detalles técnicos (para soporte)</summary>
            <SetupChecklist missing={setup.missing} keyReady={setup.keyReady} scopes={setup.accountScopes} />
          </details>
        </>
      ) : null}
    </div>
  );
}

function SetupChecklist({ missing, keyReady, scopes }: { missing: string[]; keyReady: boolean; scopes: string[] }) {
  const redirect = `${publicEnv.siteUrl}${TIKTOK_CALLBACK_PATH}`;
  return (
    <section className="aform" aria-labelledby="tt-setup-h">
      <h2 className="h4" id="tt-setup-h">
        Configurar TikTok {missing.length || !keyReady ? <Badge tone="warn">Pendiente</Badge> : <Badge tone="ok">Listo</Badge>}
      </h2>
      <ol className="internal-notes">
        <li>
          Crea una cuenta de desarrollador en <a href="https://business-api.tiktok.com/portal" target="_blank" rel="noreferrer">business-api.tiktok.com</a> (TikTok API for Business) con la misma cuenta de TikTok for Business que administra los anuncios.
        </li>
        <li>
          Crea una app (<em>My Apps → Create</em>). En <strong>Advertiser redirect URL</strong> y en el redirect de cuentas de TikTok usa exactamente:
          <br />
          <code>{redirect}</code>
          <br />
          <small className="muted">En desarrollo local agrega también <code>http://localhost:3005{TIKTOK_CALLBACK_PATH}</code>.</small>
        </li>
        <li>
          Permisos (scopes) de solo lectura: <strong>Ad Account Management</strong> (leer cuentas), <strong>Ads Management</strong> (leer campañas) y <strong>Reporting</strong> para TikTok Ads; y en <strong>TikTok Accounts</strong>: <code>{scopes.join(", ")}</code> para las estadísticas del perfil.
        </li>
        <li>Envía la app a revisión. TikTok suele aprobarla en 1 a 3 días hábiles (los permisos de TikTok Accounts pueden tardar más y piden explicar el uso).</li>
        <li>
          Copia el <strong>App ID</strong> y el <strong>Secret</strong> como variables de entorno (en <code>.env.local</code> y en Vercel → Settings → Environment Variables, Production y Preview), y vuelve a desplegar:
          <ul>
            <li>
              <code>TIKTOK_APP_ID</code> {missing.includes("TIKTOK_APP_ID") ? <Badge tone="warn">Falta</Badge> : <Badge tone="ok">Configurado</Badge>}
            </li>
            <li>
              <code>TIKTOK_APP_SECRET</code> {missing.includes("TIKTOK_APP_SECRET") ? <Badge tone="warn">Falta</Badge> : <Badge tone="ok">Configurado</Badge>}
            </li>
            <li>
              <code>TIKTOK_TOKEN_KEY</code> (o <code>MAIL_TOKEN_KEY</code>, 32 bytes en base64) para cifrar los tokens {keyReady ? <Badge tone="ok">Configurado</Badge> : <Badge tone="warn">Falta</Badge>}
            </li>
          </ul>
        </li>
        <li>Vuelve aquí y pulsa «Conectar TikTok Ads» y luego «Conectar cuenta de TikTok».</li>
      </ol>
    </section>
  );
}

function ConnectLink({ flow, children }: { flow: "ads" | "cuenta"; children: ReactNode }) {
  return (
    <a className="btn btn--dark" href={`/api/admin/tiktok/conectar${flow === "cuenta" ? "?tipo=cuenta" : ""}`}>
      <span>{children}</span>
    </a>
  );
}

async function AdsTab({ conn, days }: { conn: TikTokConnection | null; days: number }) {
  if (!conn?.hasAdsToken) {
    return (
      <section className="aform" aria-labelledby="tt-ads-h">
        <h2 className="h4" id="tt-ads-h">TikTok Ads</h2>
        <p className="muted">Conecta la cuenta de TikTok for Business para ver gasto, clics, conversiones y compras de tus campañas.</p>
        <div className="aform__row">
          <ConnectLink flow="ads">Conectar TikTok Ads</ConnectLink>
        </div>
      </section>
    );
  }
  if (conn.ads_needs_reconnect) {
    return (
      <section className="stack">
        <Banner tone="warn">La conexión con TikTok Ads expiró o fue revocada.{conn.ads_last_error ? ` (${conn.ads_last_error})` : ""}</Banner>
        <div className="aform__row">
          <ConnectLink flow="ads">Reconectar</ConnectLink>
          <DisconnectTikTokButton flow="ads" label="TikTok Ads" />
        </div>
      </section>
    );
  }

  let advertisers: Awaited<ReturnType<typeof cachedAdvertisers>> = [];
  let advError: string | null = null;
  try {
    advertisers = await cachedAdvertisers();
  } catch (e) {
    advError = tiktokErrorMessage(e);
  }
  const current = advertisers.find((a) => a.id === conn.advertiser_id);
  const currency = conn.advertiser_currency ?? current?.currency ?? null;

  let report: AdsReport | null = null;
  let reportError: string | null = null;
  if (conn.advertiser_id) {
    try {
      report = await cachedAdsReport(conn.advertiser_id, days);
    } catch (e) {
      reportError = tiktokErrorMessage(e);
    }
  }
  const store = report ? await storeRevenue(report.range) : null;
  const t = report?.total;
  const sameCurrency = !currency || currency === "CLP";

  return (
    <section className="stack" aria-labelledby="tt-ads-h">
      <div className="aform__row">
        <h2 className="h4" id="tt-ads-h">
          TikTok Ads {conn.advertiser_name ?? current?.name ? <Badge tone="info">{conn.advertiser_name ?? current?.name}</Badge> : null}
        </h2>
        <DisconnectTikTokButton flow="ads" label="TikTok Ads" />
      </div>
      {advError ? (
        <Banner tone="error">
          {advError} <a href="/api/admin/tiktok/conectar">Reconectar</a>
        </Banner>
      ) : null}
      {advertisers.length > 1 || !conn.advertiser_id ? <AdvertiserPicker options={advertisers} current={conn.advertiser_id} /> : null}
      {!conn.advertiser_id ? <p className="muted">Elige la cuenta publicitaria para ver los resultados.</p> : null}
      {reportError ? (
        <Banner tone="error">
          {reportError} <a href="/api/admin/tiktok/conectar">Reconectar</a>
        </Banner>
      ) : null}
      {t && report && store ? (
        <>
          <div className="kpis" aria-label="Indicadores de TikTok Ads">
            <div className="kpi">
              <span>Gasto {days} días</span>
              <strong>{fmtMoney(t.spend, currency)}</strong>
              <small>
                {fmtNum(t.impressions)} impresiones · {fmtNum(t.clicks)} clics · CTR {t.ctr.toFixed(2)}%
              </small>
            </div>
            <div className="kpi">
              <span>Conversiones (TikTok)</span>
              <strong>{fmtNum(t.conversions)}</strong>
              <small>{t.conversions ? `${fmtMoney(t.spend / t.conversions, currency)} por conversión` : "Sin conversiones atribuidas"}</small>
            </div>
            <div className="kpi">
              <span>Compras (TikTok)</span>
              <strong>{fmtNum(t.purchases)}</strong>
              <small>
                {t.purchaseValue ? `${fmtMoney(t.purchaseValue, currency)} en valor` : "Sin valor de compra informado"}
                {t.spend && t.purchaseValue ? ` · ROAS ${(t.purchaseValue / t.spend).toFixed(2)}` : ""}
              </small>
            </div>
            <div className="kpi">
              <span>Ventas reales tienda</span>
              <strong>{formatCLP(store.revenue)}</strong>
              <small>
                {store.orders} {store.orders === 1 ? "pedido pagado" : "pedidos pagados"} (todos los canales)
                {sameCurrency && t.spend && store.revenue ? ` · gasto = ${((t.spend / store.revenue) * 100).toFixed(1)}% de ventas` : ""}
              </small>
            </div>
          </div>
          <p className="muted">
            <small>
              Del {report.range.since} al {report.range.until}. TikTok atribuye conversiones según su ventana de atribución; las ventas reales son los pedidos pagados en la tienda en el mismo periodo, de cualquier canal.
            </small>
          </p>
          <h3 className="h4">Campañas principales</h3>
          {report.campaigns.length ? (
            <table className="atable">
              <thead>
                <tr>
                  <th scope="col">Campaña</th>
                  <th scope="col">Gasto</th>
                  <th scope="col">Impresiones</th>
                  <th scope="col">Clics</th>
                  <th scope="col">CTR</th>
                  <th scope="col">Conversiones</th>
                  <th scope="col">Compras</th>
                </tr>
              </thead>
              <tbody>
                {report.campaigns.slice(0, 10).map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{fmtMoney(c.spend, currency)}</td>
                    <td>{fmtNum(c.impressions)}</td>
                    <td>{fmtNum(c.clicks)}</td>
                    <td>{c.ctr.toFixed(2)}%</td>
                    <td>{fmtNum(c.conversions)}</td>
                    <td>{fmtNum(c.purchases)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No hubo campañas con actividad en este periodo.</p>
          )}
        </>
      ) : null}
    </section>
  );
}

async function ProfileTab({ conn, days }: { conn: TikTokConnection | null; days: number }) {
  if (!conn?.hasAccountToken) {
    return (
      <section className="aform" aria-labelledby="tt-pf-h">
        <h2 className="h4" id="tt-pf-h">Perfil de TikTok</h2>
        <p className="muted">
          Conecta la cuenta de TikTok de la marca (debe ser una cuenta de empresa / Business Account) para ver seguidores, vistas de videos y del perfil, me gusta y el rendimiento de los últimos videos.
        </p>
        <Banner tone="info">
          Requiere aprobación de TikTok: la app debe tener aprobados los permisos de <strong>TikTok Accounts</strong> (estadísticas del perfil y lista de videos). Mientras no estén aprobados, TikTok rechazará la conexión.
        </Banner>
        <div className="aform__row">
          <ConnectLink flow="cuenta">Conectar cuenta de TikTok</ConnectLink>
        </div>
      </section>
    );
  }
  if (conn.account_needs_reconnect) {
    return (
      <section className="stack">
        <Banner tone="warn">La conexión con la cuenta de TikTok expiró o fue revocada.{conn.account_last_error ? ` (${conn.account_last_error})` : ""}</Banner>
        <div className="aform__row">
          <ConnectLink flow="cuenta">Reconectar</ConnectLink>
          <DisconnectTikTokButton flow="account" label="la cuenta de TikTok" />
        </div>
      </section>
    );
  }

  let data: AccountOverview | null = null;
  let error: string | null = null;
  try {
    data = await cachedAccountOverview(days);
  } catch (e) {
    error = tiktokErrorMessage(e);
  }
  const p = data?.profile;
  return (
    <section className="stack" aria-labelledby="tt-pf-h">
      <div className="aform__row">
        <h2 className="h4" id="tt-pf-h">
          Perfil de TikTok {p?.username ? <Badge tone="info">@{p.username}</Badge> : null}
        </h2>
        <DisconnectTikTokButton flow="account" label="la cuenta de TikTok" />
      </div>
      {error ? (
        <Banner tone="error">
          {error} <a href="/api/admin/tiktok/conectar?tipo=cuenta">Reconectar</a>
        </Banner>
      ) : null}
      {p && data ? (
        <>
          <div className="kpis" aria-label="Estadísticas del perfil de TikTok">
            <div className="kpi">
              <span>Seguidores</span>
              <strong>{p.followers === null ? "—" : fmtNum(p.followers)}</strong>
              <small>{p.displayName ?? ""}</small>
            </div>
            <div className="kpi">
              <span>Vistas de videos ({days} días)</span>
              <strong>{fmtNum(p.videoViews)}</strong>
              <small>{fmtNum(p.profileViews)} vistas del perfil</small>
            </div>
            <div className="kpi">
              <span>Me gusta ({days} días)</span>
              <strong>{fmtNum(p.likes)}</strong>
              <small>
                {fmtNum(p.comments)} comentarios · {fmtNum(p.shares)} compartidos
              </small>
            </div>
            <div className="kpi">
              <span>Videos recientes</span>
              <strong>{data.videos.length}</strong>
              <small>{fmtNum(data.videos.reduce((n, v) => n + v.views, 0))} vistas en total</small>
            </div>
          </div>
          <h3 className="h4">Últimos videos</h3>
          {data.videos.length ? (
            <table className="atable">
              <thead>
                <tr>
                  <th scope="col">Video</th>
                  <th scope="col">Publicado</th>
                  <th scope="col">Vistas</th>
                  <th scope="col">Me gusta</th>
                  <th scope="col">Comentarios</th>
                  <th scope="col">Compartidos</th>
                </tr>
              </thead>
              <tbody>
                {data.videos.map((v) => (
                  <tr key={v.id}>
                    <td>
                      {v.url ? (
                        <a href={v.url} target="_blank" rel="noreferrer">
                          {v.caption || "Ver video"}
                        </a>
                      ) : (
                        v.caption || v.id
                      )}
                    </td>
                    <td>{v.createdAt ? new Date(v.createdAt).toLocaleDateString("es-CL", { timeZone: "America/Santiago" }) : "—"}</td>
                    <td>{fmtNum(v.views)}</td>
                    <td>{fmtNum(v.likes)}</td>
                    <td>{fmtNum(v.comments)}</td>
                    <td>{fmtNum(v.shares)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Aún no hay videos publicados.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
