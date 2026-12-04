import sharp from "sharp";
import { createClient } from "@/lib/supabase/server";
import { publicEnv } from "@/lib/env";
import { guardAdminApi, rateAllow, tooMany } from "@/features/assistant/server/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 12 * 1024 * 1024;

/**
 * Sube una foto adjunta del chat al bucket `productos/asistente/` (mismo tratamiento que las fotos
 * de producto: webp, máx. 1600 px). Subirla no cambia nada visible: solo queda disponible para
 * que una propuesta (producto o banner) la use si el admin la confirma.
 */
export async function POST(request: Request) {
  const guard = await guardAdminApi(request);
  if (!guard.ok) return guard.response;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 64_000) return Response.json({ error: "La foto supera 12 MB." }, { status: 413 });
  if (!(await rateAllow(`asistadj:${guard.me.id}`, 30, 10, 500))) return tooMany("Demasiadas fotos seguidas. Espera unos minutos.");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Archivo inválido." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return Response.json({ error: "Elige una foto." }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: "La foto supera 12 MB." }, { status: 413 });
  if (!/^image\//.test(file.type)) return Response.json({ error: "Solo imágenes (JPG, PNG o WebP)." }, { status: 415 });

  let buf: Buffer;
  try {
    buf = await sharp(Buffer.from(await file.arrayBuffer())).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
  } catch {
    return Response.json({ error: "No es una imagen válida." }, { status: 415 });
  }
  const month = new Date().toISOString().slice(0, 7);
  const name = `asistente/${month}/${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.webp`;
  const supabase = await createClient();
  const { error } = await supabase.storage.from("productos").upload(name, buf, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
  if (error) {
    console.error("[asistente] adjunto", error.message);
    return Response.json({ error: "No se pudo subir la foto." }, { status: 500 });
  }
  const url = `${publicEnv.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/productos/${name}`;
  return Response.json({ url, name: file.name.slice(0, 120) }, { headers: { "Cache-Control": "no-store" } });
}
