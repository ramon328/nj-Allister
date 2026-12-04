"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, safeNext } from "@/lib/auth/tokens";
import { publicEnv } from "@/lib/env";
import { flatten, type FormState } from "@/lib/form-state";

const email = z.string().trim().toLowerCase().min(1, "Escribe tu correo.").email("Escribe un correo válido, por ejemplo tu@correo.cl.").max(120);
const password = z.string().min(1, "Escribe tu contraseña.").min(8, "La contraseña debe tener al menos 8 caracteres.").max(128);

const customerAuthSchema = z.object({
  email,
  password,
  full_name: z.string().trim().min(2, "Escribe tu nombre y apellido.").max(80).optional(),
  next: z.string().optional(),
  website: z.string().max(0).optional(), // honeypot
});

async function rate(key: string, max: number, windowMin: number, maxDay: number): Promise<boolean> {
  const ip = await clientIp();
  const { data: ok } = await createAdminClient().rpc("rate_allow", { p_key: `${key}:${ip}`, p_max: max, p_window_min: windowMin, p_max_day: maxDay });
  return ok === true;
}

/** Entrar como cliente (comprar sin registro sigue disponible aparte). */
export async function signInCustomer(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = customerAuthSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error) };
  if (!(await rate("clogin", 10, 10, 2000))) return { status: "error", message: "Demasiados intentos. Espera unos minutos." };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: parsed.data.email, password: parsed.data.password });
  if (error) {
    if (error.message.includes("Email not confirmed")) return { status: "error", message: "Confirma tu correo con el enlace que te enviamos antes de entrar." };
    return { status: "error", message: "Correo o contraseña incorrectos." };
  }
  redirect(safeNext(parsed.data.next, "/cuenta"));
}

/** Crear cuenta de cliente (correo + contraseña). Si la confirmación de correo está activa, se avisa. */
export async function signUpCustomer(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = customerAuthSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: flatten(parsed.error) };
  if (!(await rate("csignup", 5, 15, 500))) return { status: "error", message: "Demasiados intentos. Espera unos minutos." };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.full_name ?? null },
      emailRedirectTo: `${publicEnv.siteUrl}/cuenta`,
    },
  });
  if (error) {
    if (error.message.toLowerCase().includes("already registered")) return { status: "error", message: "Ese correo ya tiene cuenta. Entra desde la pestaña Entrar." };
    return { status: "error", message: error.message };
  }
  if (data.session) redirect(safeNext(parsed.data.next, "/cuenta"));
  return { status: "success", message: "Cuenta creada. Te enviamos un correo para confirmar tu correo antes de entrar." };
}

/** Cerrar sesión de cliente. */
export async function signOutCustomer(): Promise<never> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/cuenta");
}