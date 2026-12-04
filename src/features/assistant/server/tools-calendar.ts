import "server-only";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { calendarPublishStatus, getCalendarPost, listCalendarPosts, publicUrl } from "@/features/calendar/server";
import { addDays, CAL_TZ, composeCaption, isDateStr, KIND_LABEL, normalizeHashtags, STATUS_LABEL, utcRange, utcToLocal, validateForSchedule, zonedParts, zonedToUtc } from "@/features/calendar/shared";
import type { PreviewBlock } from "../types";
import { defineRead, defineWrite } from "./define";

/* Calendario de Marketing: leer lo planificado y PROPONER programar un post que ya tiene sus archivos. */

const fecha = z.string().trim().refine(isDateStr, "Usa AAAA-MM-DD.");
const hora = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa HH:MM (24 h).");

export const calendarReadTools = [
  defineRead({
    name: "ver_calendario",
    description:
      "Calendario de publicaciones de Instagram (Marketing → Calendario): posts planificados con fecha/hora de Chile, tipo (post, carrusel, reel, historia), estado (borrador, programado, publicando, publicado, falló, cancelado), texto, cantidad de archivos, error del último intento y enlace si ya salió. También los borradores sin fecha y si Instagram está conectado. Solo lectura.",
    schema: z.object({
      desde: fecha.optional().describe("AAAA-MM-DD. Por defecto hoy - 7 días."),
      dias: z.number().int().min(1).max(92).optional().describe("Cuántos días mirar. Por defecto 45."),
    }),
    run: async ({ desde, dias }) => {
      const from = desde ?? addDays(zonedParts(new Date()).date, -7);
      const [data, status] = await Promise.all([listCalendarPosts(utcRange(from, addDays(from, dias ?? 45)), { includeCanceled: true }), calendarPublishStatus()]);
      const fmt = (p: (typeof data.posts)[number]) => {
        const l = utcToLocal(p.scheduled_at);
        return {
          id: p.id,
          fecha: l?.date ?? null,
          hora: l?.time ?? null,
          tipo: KIND_LABEL[p.kind],
          estado: STATUS_LABEL[p.status],
          archivos: p.media.length,
          texto: p.caption.slice(0, 160),
          hashtags: p.hashtags,
          error: p.last_error,
          intentos: p.attempts,
          enlace: p.permalink,
        };
      };
      return {
        instagram_conectado: status.canPublish,
        nota: status.canPublish ? `Publica solo en @${status.igUsername} (revisión cada 5 minutos).` : `No publica todavía: ${status.reason} Lo programado sale apenas se conecte (si no pasaron más de 24 h).`,
        panel: "/admin/canales/calendario",
        zona_horaria: CAL_TZ,
        posts: data.posts.map(fmt),
        borradores_sin_fecha: data.undated.map(fmt),
      };
    },
  }),
];

const programarPost = defineWrite({
  name: "programar_post",
  description:
    "PROPONE programar (o reprogramar) un post del calendario que YA tiene sus fotos/video subidos en /admin/canales/calendario: fecha y hora de Chile y, opcionalmente, texto y hashtags nuevos. No sube archivos ni publica al instante. Usa ver_calendario para obtener el id. El usuario debe confirmar.",
  schema: z.object({
    id: z.uuid().describe("id del post (de ver_calendario)."),
    fecha: fecha.describe("AAAA-MM-DD, hora de Chile."),
    hora: hora.describe("HH:MM 24 h, hora de Chile."),
    texto: z.string().max(2200).optional().describe("Texto nuevo del post (sin hashtags). Omitir para dejar el actual."),
    hashtags: z.string().max(600).optional().describe("Hashtags nuevos separados por espacio. Omitir para dejar los actuales."),
  }),
  payload: z.object({ id: z.uuid(), at: z.string(), caption: z.string().max(2200), hashtags: z.string().max(2200) }),
  prepare: async ({ id, fecha: f, hora: h, texto, hashtags }) => {
    const post = await getCalendarPost(id);
    if (!post) return { error: "No encontré ese post. Usa ver_calendario." };
    if (!["draft", "scheduled", "failed", "canceled"].includes(post.status)) return { error: `Ese post está ${STATUS_LABEL[post.status].toLowerCase()}: no se puede reprogramar.` };
    const at = zonedToUtc(f, h);
    if (!at) return { error: "Fecha u hora inválida." };
    const caption = texto?.trim() ?? post.caption;
    const tags = hashtags !== undefined ? normalizeHashtags(hashtags) : post.hashtags;
    const check = validateForSchedule({ kind: post.kind, media: post.media, caption, hashtags: tags, scheduledAt: at });
    if (check.errors.length) return { error: `No se puede programar: ${check.errors.join(" ")}${post.media.length ? "" : " Sube los archivos en /admin/canales/calendario."}` };
    const before = utcToLocal(post.scheduled_at);
    const status = await calendarPublishStatus();
    const preview: PreviewBlock[] = [
      {
        kind: "fields",
        title: `${KIND_LABEL[post.kind]} · ${post.media.length} archivo${post.media.length === 1 ? "" : "s"}`,
        rows: [
          { label: "Estado", before: STATUS_LABEL[post.status], after: "Programado" },
          { label: "Fecha y hora (Chile)", before: before ? `${before.date} ${before.time}` : "Sin fecha", after: `${f} ${h}` },
          ...(texto !== undefined || hashtags !== undefined ? [{ label: "Texto", before: composeCaption(post.caption, post.hashtags).slice(0, 200), after: composeCaption(caption, tags).slice(0, 200) }] : []),
        ],
      },
    ];
    const thumb = publicUrl(post.thumb_path);
    if (thumb) preview.push({ kind: "images", urls: [thumb] });
    for (const w of check.warnings) preview.push({ kind: "note", tone: "info", text: w });
    preview.push({ kind: "note", tone: status.canPublish ? "info" : "warn", text: status.canPublish ? `Se publicará solo en @${status.igUsername} a esa hora.` : "Instagram aún no está conectado: se publicará cuando se conecte (si no pasaron más de 24 h)." });
    return { summary: `Programar ${KIND_LABEL[post.kind].toLowerCase()} para el ${f} a las ${h}`, preview, payload: { id, at: at.toISOString(), caption, hashtags: tags } };
  },
  execute: async ({ id, at, caption, hashtags }, { me }) => {
    const post = await getCalendarPost(id);
    if (!post || !["draft", "scheduled", "failed", "canceled"].includes(post.status)) return { ok: false, message: "El post cambió de estado; revisa el calendario." };
    const when = new Date(at);
    const check = validateForSchedule({ kind: post.kind, media: post.media, caption, hashtags, scheduledAt: when });
    if (check.errors.length) return { ok: false, message: check.errors[0] };
    const changed = caption !== post.caption || hashtags !== post.hashtags;
    const { error } = await createAdminClient()
      .from("scheduled_posts")
      .update({ status: "scheduled", scheduled_at: when.toISOString(), caption, hashtags, attempts: 0, last_error: null, next_attempt_at: null, updated_by: me.id, ...(changed && !post.publish_requested_at ? { container_id: null } : {}) })
      .eq("id", id)
      .in("status", ["draft", "scheduled", "failed", "canceled"]);
    if (error) return { ok: false, message: "No se pudo programar." };
    revalidatePath("/admin/canales/calendario");
    const l = utcToLocal(when.toISOString());
    return { ok: true, message: `Programado para el ${l?.date} a las ${l?.time} (hora de Chile).` };
  },
});

export const calendarWriteTools = [programarPost];
