"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { assertAdmin } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import { customerKey } from "./queries";

const noteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(160),
  note: z.string().trim().max(2000, "La nota puede tener hasta 2000 caracteres."),
});

/** Nota interna del cliente (solo admin; RLS además lo exige). Vacía = se borra. */
export async function saveCustomerNote(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await assertAdmin();
  const parsed = noteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Nota inválida." };
  const { email, note } = parsed.data;
  const supabase = await createClient();
  const { error } = note
    ? await supabase.from("customer_notes").upsert({ email, note, updated_by: me.id }, { onConflict: "email" })
    : await supabase.from("customer_notes").delete().eq("email", email);
  if (error) return { status: "error", message: "No se pudo guardar la nota. Intenta de nuevo." };
  revalidatePath(`/admin/clientes/${customerKey(email)}`);
  return { status: "success", message: note ? "Nota guardada." : "Nota borrada." };
}
