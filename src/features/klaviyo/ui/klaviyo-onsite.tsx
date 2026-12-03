import Script from "next/script";

/**
 * klaviyo.js: formularios de suscripción hechos en Klaviyo, identificación del visitante y eventos del sitio
 * ("Viewed Product", "Added to Cart" vía lib/analytics/track). El layout lo monta solo si hay Site ID válido
 * (regex alfanumérica, seguro en la URL) y fuera de la vista previa, igual que los pixeles.
 */
export function KlaviyoOnsite({ siteId }: { siteId: string }) {
  return <Script id="klaviyo-onsite" src={`https://static.klaviyo.com/onsite/js/${siteId}/klaviyo.js?company_id=${siteId}`} strategy="afterInteractive" />;
}
