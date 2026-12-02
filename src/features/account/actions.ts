"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, getSessionProfile } from "@/lib/auth/session";
import { clientIp } from "@/lib/auth/tokens";
import { flatten, type FormState } from "@/lib/form-state";
import { passwordSchema, profileSchema } from "./schemas";

export type FavoriteResult = { ok: true; liked: boolean } | { ok: false; reason: "auth" | "error" };

/** Marca o quita un "Me gusta". Idempotente: repetir el mismo estado no falla. */
export async function setFavorite(productId: string, liked: boolean): Promise<FavoriteResult> {
  const id = z.string().uuid().safeParse(productId);
  if (!id.success || typeof liked !== "boolean") return { ok: false, reason: "error" };
  const profile = await getSessionProfile();
  if (!profile || profile.disabled) return { ok: false, reason: "auth" };
  const supabase = await createClient();
  const { error } = liked
    ? await supabase.from("favorites").upsert({ user_id: profile.id, product_id: id.data }, { onConflict: "user_id,product_id", ignoreDuplicates: true })
    : await supabase.from("favorites").delete().eq("user_id", profile.id).eq("product_id", id.data);
  if (error) {
    console.error("[favorites]", error.message);
    return { ok: false, reason: "error" };
  }
  return { ok: true, liked };
}

/** Nombre y teléfono del perfil (email no se edita aquí). */
export async function updateProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const profile = await getSessionProfile();
  if (!profile || profile.disabled) return { status: "error", message: "Tu sesión expiró. Vuelve a entrar." };
  const parsed = profileSchema.safeParse({ full_name: formData.get("full_name") ?? "", phone: formData.get("phone") ?? "" });
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ full_name: parsed.data.full_name, phone: parsed.data.phone }).eq("id", profile.id);
  if (error) {
    console.error("[profile]", error.message);
    return { status: "error", message: "No pudimos guardar tus datos. Intenta de nuevo." };
  }
  refresh();
  return { status: "success", message: "Datos guardados." };
}

/** Cambiar contraseña: pide la actual (si la cuenta tiene una) y una nueva de 8+ caracteres confirmada. */
export async function changePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getAuthUser();
  if (!user?.email) return { status: "error", message: "Tu sesión expiró. Vuelve a entrar." };
  const parsed = passwordSchema.safeParse({
    current_password: formData.get("current_password") ?? undefined,
    password: formData.get("password") ?? "",
    confirm: formData.get("confirm") ?? "",
  });
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error) };

  const ip = await clientIp();
  const { data: allowed } = await createAdminClient().rpc("rate_allow", { p_key: `cpass:${user.id}:${ip}`, p_max: 5, p_window_min: 15, p_max_day: 30 });
  if (allowed !== true) return { status: "error", message: "Demasiados intentos. Espera unos minutos." };

  const supabase = await createClient();
  const hasPassword = (user.identities ?? []).some((i) => i.provider === "email");
  if (hasPassword) {
    if (!parsed.data.current_password) return { status: "error", fieldErrors: { current_password: "Escribe tu contraseña actual." } };
    const { error: authError } = await supabase.auth.signInWithPassword({ email: user.email, password: parsed.data.current_password });
    if (authError) return { status: "error", fieldErrors: { current_password: "La contraseña actual no es correcta." } };
  }
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") return { status: "error", fieldErrors: { password: "La nueva contraseña debe ser distinta a la actual." } };
    if (error.code === "weak_password") return { status: "error", fieldErrors: { password: "Esa contraseña es muy débil. Prueba con una más larga o con números y símbolos." } };
    console.error("[password]", error.code, error.message);
    return { status: "error", message: "No pudimos cambiar tu contraseña. Intenta de nuevo." };
  }
  return { status: "success", message: "Contraseña actualizada." };
}
