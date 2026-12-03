import "server-only";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { IMAGE_MAX } from "./shared";

const BUCKET = "productos";

/**
 * Misma receta que las fotos "-hd" ya publicadas (Allister-Fotos-Mejoradas/enhance.mjs):
 * fondo blanco, lado largo a 2000 px con lanczos3, unsharp suave y webp q86.
 */
export async function enhanceToWebp(input: Buffer): Promise<Buffer> {
  const meta = await sharp(input).metadata();
  const landscape = (meta.width ?? 0) >= (meta.height ?? 0);
  return sharp(input)
    .rotate()
    .flatten({ background: "#ffffff" })
    .toColorspace("srgb")
    .resize({ width: landscape ? IMAGE_MAX : undefined, height: landscape ? undefined : IMAGE_MAX, kernel: "lanczos3" })
    .sharpen({ sigma: 0.8, m1: 0.6, m2: 1.4, x1: 2, y2: 10, y3: 20 })
    .webp({ quality: 86, effort: 5, smartSubsample: true })
    .toBuffer();
}

export function publicUrl(sb: SupabaseClient<Database>, path: string): string {
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Descarga la foto de Shopify, la mejora y la sube a `productos/<path>`. Si ya existe, reutiliza el archivo. */
export async function rehostImage(sb: SupabaseClient<Database>, src: string, path: string): Promise<string> {
  const url = publicUrl(sb, path);
  const head = await fetch(url, { method: "HEAD", cache: "no-store" }).catch(() => null);
  if (head?.ok) return url;
  let res: Response | null = null;
  for (let i = 0; i < 3; i++) {
    res = await fetch(src, { cache: "no-store", signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (res?.ok) break;
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  if (!res?.ok) throw new Error(`No se pudo descargar la foto ${src} (${res?.status ?? "sin respuesta"})`);
  const buf = await enhanceToWebp(Buffer.from(await res.arrayBuffer()));
  const { error } = await sb.storage.from(BUCKET).upload(path, buf, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`No se pudo subir ${path}: ${error.message}`);
  return url;
}
