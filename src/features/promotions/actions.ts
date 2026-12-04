"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { assertAdmin } from "@/lib/auth/session";
import { flatten, type FormState } from "@/lib/form-state";
import { promotionFormValues, promotionSchema } from "./schemas";

const DB_ERRORS: Array<[RegExp, string]> = [
  [/promotions_window/, "La fecha de término debe ser posterior a la de inicio."],
  [/promotions_free_lt_buy/, "Las unidades gratis deben ser menos que las que se llevan."],
  [/promotions_scope/, "Elige al menos una colección o tipo."],
  [/row-level security|permission denied/i, "No tienes permiso para editar promociones."],
];
const humanize = (msg: string) => DB_ERRORS.find(([re]) => re.test(msg))?.[1] ?? msg;

function revalidateStore() {
  revalidatePath("/admin/descuentos");
  // Carro, checkout y fichas leen la promoción vigente en cada request; esto limpia cualquier caché de página.
  revalidatePath("/", "layout");
}

/** Crea o edita una promoción automática (panel y asistente). */
export async function savePromotion(_prev: FormState, formData: FormData): Promise<FormState> {
  await assertAdmin();
  const parsed = promotionSchema.safeParse(promotionFormValues(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error), message: "Revisa los campos marcados." };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  const { error } = id ? await supabase.from("promotions").update(row).eq("id", id) : await supabase.from("promotions").insert(row);
  if (error) return { status: "error", message: humanize(error.message) };
  revalidateStore();
  return { status: "success", message: id ? "Promoción actualizada." : "Promoción creada." };
}

/** Activa o desactiva una promoción (no se borra: los pedidos la referencian). */
export async function setPromotionActive(id: string, active: boolean): Promise<FormState> {
  await assertAdmin();
  if (!z.string().uuid().safeParse(id).success) return { status: "error", message: "Promoción inválida." };
  const supabase = await createClient();
  const { error } = await supabase.from("promotions").update({ active }).eq("id", id);
  if (error) return { status: "error", message: humanize(error.message) };
  revalidateStore();
  return { status: "success", message: active ? "Promoción activada." : "Promoción desactivada." };
}
