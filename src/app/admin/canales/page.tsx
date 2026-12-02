import { Badge, Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { publicEnv } from "@/lib/env";
import { adminLoadTracking, pixelEnvOverrides, serverApiStatus } from "@/features/channels/queries";
import { ChannelsForm } from "@/features/channels/ui/channels-form";
import { getMetaSummary, type MetaSummary } from "@/features/meta/server";
import { getTikTokSummary, type TikTokSummary } from "@/features/tiktok/summary";
import { int, Kpi, metaStyles as s, money, roas } from "@/features/meta/ui/meta-shell";

export const metadata = { title: "Canales y seguimiento · Admin" };

const FEEDS = [
  { path: "/feeds/meta.csv", label: "Meta (Instagram / Facebook)", where: "Commerce Manager → Catálogo → Orígenes de datos → Agregar artículos → Fuente de datos → URL programada (cada hora o diaria)." },
  { path: "/feeds/tiktok.csv", label: "TikTok", where: "TikTok Ads Manager → Recursos → Catálogos → Crear → Agregar productos → Fuente de datos → URL programada." },
  { path: "/feeds/google.xml", label: "Google Merchant Center", where: "Merchant Center → Productos → Fuentes de datos → Agregar → Archivo en URL (programado)." },
];

/** Canales de venta y medición: IDs de pixeles, verificaciones de dominio, estado de las APIs de servidor y feeds. */
export default async function ChannelsPage() {
  await requireAdmin();
  const { settings, loadError } = await adminLoadTracking();
  const api = serverApiStatus();
  const env = pixelEnvOverrides();
  const site = publicEnv.siteUrl;
  const [meta, tiktok] = await Promise.all([getMetaSummary(), getTikTokSummary().catch((): TikTokSummary => ({ connected: false }))]);
  return (
    <div className="stack">
      <div>
        <h1 className="h2">Canales y seguimiento</h1>
        <p className="muted">Anuncios y perfiles de Meta (Facebook + Instagram) y TikTok, y abajo el seguimiento del sitio: pixeles, verificación de dominio y catálogos.</p>
      </div>

      <section className={s.cards} aria-label="Canales">
        <MetaCard m={meta} />
        <TikTokCard t={tiktok} />
      </section>

      <div>
        <h2 className="h3" id="seguimiento">Seguimiento y catálogos</h2>
        <p className="muted">Catálogos de productos para anuncios, pixeles que miden visitas y compras, y verificación del dominio. Los IDs se publican en el sitio al guardar.</p>
      </div>

      {loadError ? <Banner tone="error">No se pudieron cargar los ajustes. Recarga la página; si sigue, revisa que la migración 0011 esté aplicada.</Banner> : null}
      {env.meta || env.ga4 || env.tiktok ? (
        <Banner tone="info">Hay IDs fijados por variable de entorno en el servidor ({[env.meta && "Meta", env.ga4 && "GA4", env.tiktok && "TikTok"].filter(Boolean).join(", ")}): mandan sobre lo que guardes aquí.</Banner>
      ) : null}

      <section className="stack" aria-labelledby="api-h">
        <h2 className="h4" id="api-h">Envío desde el servidor (compras)</h2>
        <p className="muted">Además del pixel, cada compra pagada se envía directo desde el servidor (no la bloquean los bloqueadores de anuncios ni iOS). Los tokens son secretos: se configuran como variables de entorno en Vercel, no aquí.</p>
        <ul className="internal-notes">
          <li>Meta Conversions API (<code>META_CAPI_TOKEN</code>): {api.metaCapi ? <Badge tone="ok">Configurado</Badge> : <Badge tone="warn">Falta</Badge>}</li>
          <li>TikTok Events API (<code>TIKTOK_EVENTS_TOKEN</code>): {api.tiktokEvents ? <Badge tone="ok">Configurado</Badge> : <Badge tone="warn">Falta</Badge>}</li>
        </ul>
      </section>

      <ChannelsForm initial={settings} />

      <section className="stack" aria-labelledby="feeds-h">
        <h2 className="h4" id="feeds-h">Catálogos (feeds de productos)</h2>
        <p className="muted">Se actualizan solos cada hora con precios, stock y fotos. Copia la URL en cada plataforma:</p>
        <ul className="internal-notes">
          {FEEDS.map((f) => (
            <li key={f.path}><strong>{f.label}:</strong> <code>{site}{f.path}</code><br /><small className="muted">{f.where}</small></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function status(connected: boolean, reconnect: boolean) {
  return connected ? (reconnect ? <Badge tone="bad">Reconectar</Badge> : <Badge tone="ok">Conectado</Badge>) : <Badge tone="warn">Sin conectar</Badge>;
}

function MetaCard({ m }: { m: MetaSummary }) {
  return (
    <article className={s.channel} aria-labelledby="ch-meta">
      <div className={s.channelHead}>
        <h2 className="h4" id="ch-meta">Meta · Facebook e Instagram</h2>
        {status(m.connected, m.needsReconnect)}
      </div>
      {m.connected ? (
        <div className={s.grid}>
          <Kpi label="Inversión 7 días" value={m.spend7d === undefined ? "—" : money(m.spend7d, m.currency)} />
          <Kpi label="ROAS 7 días (Meta)" value={m.roas7d === undefined ? "—" : roas(m.roas7d)} />
          <Kpi label="Compras 7 días" value={m.purchases7d === undefined ? "—" : int(m.purchases7d)} />
          <Kpi label={m.igUsername ? `Seguidores @${m.igUsername}` : "Seguidores Instagram"} value={m.followers === undefined ? "—" : int(m.followers)} />
        </div>
      ) : (
        <p className="muted">{m.configured ? "Conecta la cuenta de Facebook de la tienda para ver anuncios, Instagram y publicar productos." : "Falta META_APP_SECRET en el servidor para conectar."}</p>
      )}
      <div>
        <a className="btn btn--dark" href="/admin/canales/meta"><span>{m.connected ? "Abrir Meta" : "Conectar Meta"}</span></a>
      </div>
    </article>
  );
}

function TikTokCard({ t }: { t: TikTokSummary }) {
  return (
    <article className={s.channel} aria-labelledby="ch-tiktok">
      <div className={s.channelHead}>
        <h2 className="h4" id="ch-tiktok">TikTok</h2>
        {status(t.connected, false)}
      </div>
      {t.connected ? (
        <div className={s.grid}>
          <Kpi label="Inversión 7 días" value={t.spend7d === undefined ? "—" : int(t.spend7d)} hint={t.advertiserName} />
          <Kpi label="Conversiones 7 días" value={t.conversions7d === undefined ? "—" : int(t.conversions7d)} />
          <Kpi label="Seguidores" value={t.followers === undefined ? "—" : int(t.followers)} />
          <Kpi label="Reproducciones 7 días" value={t.views7d === undefined ? "—" : int(t.views7d)} />
        </div>
      ) : (
        <p className="muted">Conecta TikTok Ads y el perfil de TikTok de la tienda.</p>
      )}
      <div>
        <a className="btn btn--dark" href="/admin/canales/tiktok"><span>{t.connected ? "Abrir TikTok" : "Conectar TikTok"}</span></a>
      </div>
    </article>
  );
}
