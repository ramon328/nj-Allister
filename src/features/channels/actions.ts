"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { assertAdmin } from "@/lib/auth/session";
import type { Json } from "@/lib/supabase/database.types";
import { CMS_TAGS } from "@/features/cms/tags";
import { issuesByPath, type CmsResult } from "@/features/cms/schemas";
import { trackingSchema } from "./schemas";

/** Guarda los IDs de pixeles y verificaciones. Admin verificado aquí y por RLS (is_admin) en la BD. */
export async function saveTrackingSettings(input: unknown): Promise<CmsResult> {
  let me;
  try {
    me = await assertAdmin();
  } catch {
    return { ok: false, message: "No tienes permiso para cambiar esta configuración." };
  }
  const parsed = trackingSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Revisa los campos marcados.", fieldErrors: issuesByPath(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("site_settings").update({ tracking: parsed.data as Json, updated_by: me.id }).eq("id", 1);
  if (error) {
    console.error("[channels] guardar:", error.message);
    return { ok: false, message: "No se pudo guardar. Intenta de nuevo." };
  }
  revalidateTag(CMS_TAGS.settings, { expire: 0 });
  revalidatePath("/", "layout");
  revalidatePath("/admin/canales");
  return { ok: true, message: "Guardado. Los cambios ya están en el sitio." };
}
