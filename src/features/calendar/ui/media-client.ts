"use client";
import type { ScheduledMedia } from "@/lib/supabase/database.types";
import { prepareCalendarUpload } from "../actions";
import { detectVideoCodec, uploadKind } from "../shared";

/* Subida desde el navegador: medidas, duración y códec se leen aquí (sin pasar el archivo por el servidor). */

async function imageDims(file: File): Promise<{ width: number; height: number }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return { width: 0, height: 0 };
  }
}

async function videoMeta(file: File): Promise<{ width: number; height: number; duration: number; poster: Blob | null }> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error("video"));
      setTimeout(() => rej(new Error("timeout")), 15_000);
    });
    const meta = { width: v.videoWidth, height: v.videoHeight, duration: Number.isFinite(v.duration) ? Math.round(v.duration * 10) / 10 : 0 };
    v.currentTime = Math.min(1, (v.duration || 2) / 3);
    await new Promise<void>((res) => {
      v.onseeked = () => res();
      setTimeout(res, 4000);
    });
    const w = Math.min(720, v.videoWidth || 720);
    const h = Math.round(w * ((v.videoHeight || 1280) / (v.videoWidth || 720)));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")?.drawImage(v, 0, 0, w, h);
    const poster = await new Promise<Blob | null>((res) => c.toBlob((b) => res(b), "image/png"));
    return { ...meta, poster };
  } catch {
    return { width: 0, height: 0, duration: 0, poster: null };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Códec del video: la caja moov va al principio o al final del archivo. */
async function videoCodec(file: File): Promise<string | undefined> {
  const SLICE = 2 * 1024 * 1024;
  const parts = [file.slice(0, SLICE), file.size > SLICE ? file.slice(Math.max(SLICE, file.size - SLICE)) : null];
  for (const p of parts) {
    if (!p) continue;
    const c = detectVideoCodec(new Uint8Array(await p.arrayBuffer()));
    if (c) return c;
  }
  return undefined;
}

async function put(url: string, body: Blob, type: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "PUT", body, headers: { "Content-Type": type || "application/octet-stream", "x-upsert": "false" } });
    return res.ok;
  } catch {
    return false;
  }
}

export type UploadOutcome = { ok: true; postId: string; media: ScheduledMedia[]; posterPath: string | null; previews: Record<string, string> } | { ok: false; message: string };

/**
 * Sube archivos a scheduled/<postId>/ (postId null = post nuevo). Devuelve los ítems con medidas,
 * y la portada del primer video para la miniatura del calendario.
 */
export async function uploadToPost(postId: string | null, files: File[]): Promise<UploadOutcome> {
  const hasVideo = files.some((f) => uploadKind(f.name, f.type)?.kind === "video");
  const prep = await prepareCalendarUpload(postId, files.map((f) => ({ name: f.name, size: f.size, type: f.type })), hasVideo);
  if (!prep.ok || !prep.data) return { ok: false, message: prep.message };
  const { uploads, poster } = prep.data;
  const media: ScheduledMedia[] = [];
  const previews: Record<string, string> = {};
  let posterPath: string | null = null;
  for (const [i, f] of files.entries()) {
    const k = uploadKind(f.name, f.type);
    const u = uploads[i];
    if (!k || !u) continue;
    if (k.kind === "video") {
      const [meta, codec] = await Promise.all([videoMeta(f), videoCodec(f)]);
      if (!(await put(u.url, f, k.mime))) return { ok: false, message: `No se pudo subir ${f.name}. Revisa tu conexión.` };
      media.push({ path: u.path, type: "video", width: meta.width, height: meta.height, duration: meta.duration || undefined, codec });
      if (meta.poster && poster && !posterPath && (await put(poster.url, meta.poster, "image/png"))) posterPath = poster.path;
      previews[u.path] = URL.createObjectURL(meta.poster ?? f);
    } else {
      const dims = await imageDims(f);
      if (!(await put(u.url, f, k.mime))) return { ok: false, message: `No se pudo subir ${f.name}. Revisa tu conexión.` };
      media.push({ path: u.path, type: "image", width: dims.width, height: dims.height });
      previews[u.path] = URL.createObjectURL(f);
    }
  }
  return { ok: true, postId: prep.data.postId, media, posterPath, previews };
}
