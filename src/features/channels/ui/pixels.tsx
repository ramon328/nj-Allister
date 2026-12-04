"use client";
import { useEffect, useRef } from "react";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { registerDispatcher, trackPageView } from "@/lib/analytics/track";
import type { PixelConfig } from "../schemas";

/**
 * Pixeles de Meta, TikTok y GA4. Solo se renderiza si hay al menos un ID (el layout lo decide),
 * y cada plataforma solo si su ID existe. Carga afterInteractive: no bloquea el primer render.
 * Los IDs llegan ya validados por regex (solo dígitos / mayúsculas), así que el script inline es seguro.
 */
export function Pixels({ config }: { config: PixelConfig }) {
  const path = usePathname();
  const first = useRef(true);

  useEffect(() => {
    registerDispatcher();
  }, []);

  // PageView en navegación del cliente (la primera la manda el script de inicio).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    trackPageView();
  }, [path]);

  const cfg = JSON.stringify(config).replace(/</g, "\\u003c");
  const init = `(function(w,d){var c=${cfg};
if(c.meta){!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(w,d,'script','https://connect.facebook.net/en_US/fbevents.js');w.fbq('init',c.meta);w.fbq('track','PageView');}
if(c.tiktok){!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{};ttq._i[e]=[];ttq._i[e]._u=r;ttq._t=ttq._t||{};ttq._t[e]=+new Date;ttq._o=ttq._o||{};ttq._o[e]=n||{};var s=d.createElement("script");s.type="text/javascript";s.async=!0;s.src=r+"?sdkid="+e+"&lib="+t;var f=d.getElementsByTagName("script")[0];f.parentNode.insertBefore(s,f)};ttq.load(c.tiktok);ttq.page();}(w,d,'ttq');}
if(c.ga4){w.dataLayer=w.dataLayer||[];w.gtag=function(){w.dataLayer.push(arguments)};w.gtag('js',new Date());w.gtag('config',c.ga4);}
w.__alReady=true;if(w.__alDispatch){var q=w.__alQueue||[];w.__alQueue=[];for(var i=0;i<q.length;i++)w.__alDispatch(q[i]);}
})(window,document);`;

  return (
    <>
      {config.ga4 ? <Script id="al-gtag" src={`https://www.googletagmanager.com/gtag/js?id=${config.ga4}`} strategy="afterInteractive" /> : null}
      <Script id="al-pixels" strategy="afterInteractive">{init}</Script>
    </>
  );
}
