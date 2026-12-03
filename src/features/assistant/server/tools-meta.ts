import "server-only";
import { z } from "zod";
import { cachedAdInsights, cachedIgOverview, getMetaConnection, metaErrorMessage, storeRevenue } from "@/features/meta/server";
import { adminSocialPosts, metaSocialStatus } from "@/features/social/server";
import { headlineViews, rankFame, SOURCE_LABEL } from "@/features/social/shared";
import { defineRead } from "./define";

/** Meta (solo lectura). Publicar en Instagram o cambiar anuncios NO se hace desde el asistente. */
export const metaReadTools = [
  defineRead({
    name: "ver_meta",
    description:
      "Resumen de Meta: estado de la conexión, anuncios de Facebook/Instagram (inversión, impresiones, clics, CTR, compras, ROAS y top 5 campañas) comparados con las ventas reales de la tienda en el mismo período, y estadísticas del Instagram (seguidores, alcance, últimas publicaciones). Solo lectura.",
    schema: z.object({ dias: z.union([z.literal(7), z.literal(30)]).optional().describe("7 o 30. Por defecto 30.") }),
    run: async ({ dias }) => {
      const d = dias ?? 30;
      const { conn } = await getMetaConnection();
      if (!conn?.hasToken || !conn.fb_user_id) return { conectado: false, nota: "Meta no está conectado. Se conecta en /admin/canales/meta." };
      const base = {
        conectado: true,
        como: conn.fb_user_name,
        requiere_reconectar: conn.needs_reconnect,
        expira: conn.token_expires_at,
        cuenta_publicitaria: conn.ad_account_name,
        moneda: conn.ad_account_currency,
        instagram: conn.ig_username ? `@${conn.ig_username}` : null,
        pixel: conn.pixel_id,
        nota: "Publicar en Instagram: solo el dueño desde /admin/canales/meta/publicar. El asistente no publica ni cambia anuncios.",
      };
      const [ads, ig] = await Promise.allSettled([
        conn.ad_account_id ? cachedAdInsights(conn.ad_account_id, d) : Promise.reject(new Error("Sin cuenta publicitaria elegida.")),
        conn.ig_user_id ? cachedIgOverview(conn.ig_user_id) : Promise.reject(new Error("Sin Instagram elegido.")),
      ]);
      let anuncios: unknown;
      if (ads.status === "fulfilled") {
        const store = await storeRevenue(ads.value.range);
        const t = ads.value.total;
        anuncios = {
          rango: ads.value.range,
          inversion: t.spend,
          impresiones: t.impressions,
          clics: t.clicks,
          ctr_pct: Number(t.ctr.toFixed(2)),
          compras_segun_meta: t.purchases,
          valor_compras_segun_meta: t.purchaseValue,
          roas_segun_meta: t.roas === null ? null : Number(t.roas.toFixed(2)),
          ventas_reales_tienda_clp: store.revenue,
          pedidos_pagados_tienda: store.orders,
          roas_real: t.spend > 0 && (!conn.ad_account_currency || conn.ad_account_currency === "CLP") ? Number((store.revenue / t.spend).toFixed(2)) : null,
          top_campanas: ads.value.campaigns.map((c) => ({ nombre: c.name, inversion: c.spend, clics: c.clicks, compras: c.purchases, roas: c.roas === null ? null : Number(c.roas.toFixed(2)) })),
        };
      } else anuncios = { error: ads.reason instanceof Error && !("code" in ads.reason) ? ads.reason.message : metaErrorMessage(ads.reason) };
      const instagram =
        ig.status === "fulfilled"
          ? {
              seguidores: ig.value.followers,
              publicaciones: ig.value.mediaCount,
              alcance_28_dias: ig.value.insights.reach,
              visitas_perfil_28_dias: ig.value.insights.profileViews,
              ultimas: ig.value.media.map((m) => ({ fecha: m.timestamp, me_gusta: m.likes, comentarios: m.comments, alcance: m.reach ?? null, texto: m.caption.slice(0, 80) })),
            }
          : { error: ig.reason instanceof Error && !("code" in ig.reason) ? ig.reason.message : metaErrorMessage(ig.reason) };
      return { ...base, dias: d, anuncios, instagram_stats: instagram };
    },
  }),

  defineRead({
    name: "ver_contenido_social",
    description:
      "Contenido social (Marketing → Contenido social): reels, posts y anuncios con su video/foto, métricas (vistas, me gusta, comentarios, compartidos, guardados, inversión y ROAS de anuncios), productos vinculados (principal), si se muestra en la tienda, cuál es el más visto, y cuántos clics y agregados al carro generó cada reel en la tienda. Solo lectura.",
    schema: z.object({
      solo_visibles: z.boolean().optional().describe("true = solo los que se muestran en la tienda."),
      limite: z.number().int().min(1).max(50).optional().describe("Por defecto 20."),
    }),
    run: async ({ solo_visibles, limite }) => {
      const [posts, meta] = await Promise.all([adminSocialPosts(), metaSocialStatus()]);
      const list = (solo_visibles ? posts.filter((p) => p.visible) : posts).slice(0, limite ?? 20);
      const fame = rankFame(posts.filter((p) => p.visible).map((p) => ({ id: p.id, metrics: p.metrics, productIds: p.products.map((x) => x.id) })));
      return {
        meta_conectado: meta.connected,
        nota: meta.connected ? "Se sincroniza solo cada día; lo nuevo entra oculto hasta vincular producto." : `Modo manual: ${meta.reason ?? ""}`,
        total: posts.length,
        en_tienda: posts.filter((p) => p.visible).length,
        panel: "/admin/canales/social",
        publicaciones: list.map((p) => ({
          id: p.id,
          origen: SOURCE_LABEL[p.source],
          tipo: p.media_type,
          fecha: p.posted_at,
          enlace: p.permalink,
          texto: p.caption.slice(0, 120),
          en_tienda: p.visible,
          destacado: p.featured,
          mas_visto_de_la_tienda: fame.get(p.id)?.global ?? false,
          distintivo: p.badge_text || "(automático)",
          vistas: headlineViews(p.metrics) || null,
          metricas: p.metrics,
          clics_en_tienda: p.clicks,
          agregados_al_carro: p.add_to_cart,
          productos: p.products.map((x) => ({ nombre: x.name, sku: x.sku, principal: x.is_primary })),
          sugeridos: p.suggestions.map((x) => x.name),
        })),
      };
    },
  }),
];
