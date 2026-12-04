import type { OrderAttributionRow } from "@/lib/supabase/database.types";
import { formatDateTime } from "@/lib/format";

/** Panel admin: de dónde vino el pedido (primer toque) y qué identificadores de anuncios trae. */
export function OrderAttribution({ data }: { data: OrderAttributionRow | null }) {
  if (!data) {
    return (
      <details className="acollapse">
        <summary>Origen del pedido</summary>
        <p className="muted">Sin datos de origen (pedido anterior a la medición o visita directa sin cookies).</p>
      </details>
    );
  }
  const source = data.utm_source ? [data.utm_source, data.utm_medium].filter(Boolean).join(" / ") : data.referrer ? `${data.referrer} (referente)` : "Directo";
  const ads = [data.fbc ? "clic de anuncio Meta" : null, data.ttclid ? "clic de anuncio TikTok" : null, data.gclid ? "clic de anuncio Google" : null].filter(Boolean).join(" · ");
  const rows: Array<[string, string | null]> = [
    ["Fuente / medio", source],
    ["Campaña", data.utm_campaign],
    ["Contenido", data.utm_content],
    ["Término", data.utm_term],
    ["Página de llegada", data.landing_path],
    ["Primera visita", data.first_seen_at ? formatDateTime(data.first_seen_at) : null],
    ["Anuncios", ads || null],
    ["Navegador identificado", [data.fbp ? "Meta (fbp)" : null, data.ttp ? "TikTok (ttp)" : null].filter(Boolean).join(" · ") || null],
  ];
  return (
    <details className="acollapse" open>
      <summary>Origen del pedido: {source}</summary>
      <ul className="internal-notes">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <li key={k}><strong>{k}:</strong> {v}</li>
        ))}
      </ul>
    </details>
  );
}
