import { isAuthError, MetaError, type MetaConfig } from "@/lib/meta/graph";
import { createIgContainer, findRecentIgMedia, igContainerStatus, igPermalink, igPublishContainer, waitIgContainer, type IgItem } from "@/lib/meta/publish";
import type { ScheduledPostRow } from "@/lib/supabase/database.types";
import { composeCaption, failureOutcome, STALE_AFTER_MS } from "./shared";

/*
 * Motor de publicación de UN post ya tomado (status = publishing). Puro respecto de la base: recibe cómo
 * guardar (`save`) y cómo preparar las URLs públicas, así se prueba con fetch simulado.
 *
 * Nunca publica dos veces:
 *   - published_media_id ya puesto → solo se repara el estado.
 *   - El contenedor se guarda apenas se crea; un reintento lo consulta en vez de crear otro.
 *     PUBLISHED → se da por publicado (y se busca el id del post); FINISHED → recién ahí /media_publish.
 *   - Un error después de pedir /media_publish no borra el contenedor: el siguiente intento lo verifica.
 */

export type EnginePost = Pick<ScheduledPostRow, "id" | "kind" | "media" | "caption" | "hashtags" | "attempts" | "container_id" | "publish_requested_at" | "published_media_id" | "scheduled_at" | "permalink">;

export type EngineDeps = {
  cfg: MetaConfig;
  token: string;
  igUserId: string;
  prepareItems: (post: EnginePost) => Promise<IgItem[]>;
  save: (patch: Partial<ScheduledPostRow>) => Promise<void>;
  /** Tiempo máximo esperando que Instagram procese (videos); después sigue la próxima ejecución. */
  budgetMs: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

export type AdvanceResult =
  | { outcome: "published"; mediaId: string | null; permalink: string | null; recovered: boolean }
  | { outcome: "pending" }
  | { outcome: "retry" | "failed"; error: string; authError: boolean };

export async function advancePost(post: EnginePost, deps: EngineDeps): Promise<AdvanceResult> {
  const now = deps.now ?? (() => new Date());
  const { cfg, token, igUserId } = deps;

  if (post.published_media_id) {
    await deps.save({ status: "published", claimed_at: null, next_attempt_at: null });
    return { outcome: "published", mediaId: post.published_media_id, permalink: post.permalink, recovered: true };
  }

  // Muy atrasado (p. ej. Instagram estuvo desconectado días): no se publica de sorpresa.
  const due = post.scheduled_at ? new Date(post.scheduled_at).getTime() : now().getTime();
  if (!post.container_id && !post.publish_requested_at && now().getTime() - due > STALE_AFTER_MS) {
    const error = "Se pasó la hora por más de 24 horas sin poder publicar. Reprográmalo o publícalo ahora.";
    await deps.save({ status: "failed", last_error: error, claimed_at: null, next_attempt_at: null });
    return { outcome: "failed", error, authError: false };
  }

  try {
    let container = post.container_id;
    if (container) {
      const st = await igContainerStatus(cfg, token, container);
      if (st.code === "PUBLISHED") {
        const since = new Date(post.publish_requested_at ?? post.scheduled_at ?? now().toISOString());
        const found = await findRecentIgMedia(cfg, token, igUserId, since, composeCaption(post.caption, post.hashtags)).catch(() => null);
        await deps.save({ status: "published", published_media_id: found?.id ?? null, permalink: found?.permalink ?? null, published_at: now().toISOString(), last_error: null, claimed_at: null, next_attempt_at: null });
        return { outcome: "published", mediaId: found?.id ?? null, permalink: found?.permalink ?? null, recovered: true };
      }
      if (st.code === "ERROR" || st.code === "EXPIRED") {
        container = null;
        await deps.save({ container_id: null, publish_requested_at: null });
      }
    }

    if (!container) {
      const items = await deps.prepareItems(post);
      const caption = post.kind === "story" ? "" : composeCaption(post.caption, post.hashtags);
      const r = await createIgContainer(cfg, token, igUserId, { kind: post.kind, items, caption });
      container = r.containerId;
      await deps.save({ container_id: container });
    }

    const state = await waitIgContainer(cfg, token, container, { budgetMs: deps.budgetMs, sleep: deps.sleep, now: () => now().getTime() });
    if (state === "IN_PROGRESS") {
      // Instagram sigue procesando el video: queda "publicando" y la próxima ejecución continúa.
      await deps.save({ status: "publishing", claimed_at: null });
      return { outcome: "pending" };
    }
    if (state === "PUBLISHED") {
      await deps.save({ status: "published", published_at: now().toISOString(), last_error: null, claimed_at: null, next_attempt_at: null });
      return { outcome: "published", mediaId: null, permalink: null, recovered: true };
    }

    await deps.save({ publish_requested_at: now().toISOString() });
    const mediaId = await igPublishContainer(cfg, token, igUserId, container);
    // Lo primero es dejar constancia del id: con él, nada vuelve a publicar este post.
    await deps.save({ status: "published", published_media_id: mediaId, published_at: now().toISOString(), last_error: null, claimed_at: null, next_attempt_at: null });
    const permalink = await igPermalink(cfg, token, mediaId);
    if (permalink) await deps.save({ permalink });
    return { outcome: "published", mediaId, permalink, recovered: false };
  } catch (e) {
    const error = (e instanceof Error ? e.message : "Error desconocido").slice(0, 480);
    const out = failureOutcome(post.attempts, now());
    await deps.save({ ...out, last_error: error, claimed_at: null }).catch(() => undefined);
    return { outcome: out.status === "failed" ? "failed" : "retry", error, authError: isAuthError(e) || (e instanceof MetaError && e.code === "auth") };
  }
}
