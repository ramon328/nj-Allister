"use client";
import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { Banner, Btn, Field, Input, useFocusFirstError } from "@/components/ui";
import { initialFormState, type FormState } from "@/lib/form-state";
import { SiteImg } from "@/features/site/components/site-img";
import { signInCustomer, signUpCustomer } from "../customer-actions";

/** Acceso de clientes: Entrar / Crear cuenta con correo. La compra sin registro sigue en el checkout. */
export function CustomerAuth({ next, error, initialTab = "login" }: { next?: string; error?: string; initialTab?: "login" | "signup" }) {
  const [tab, setTab] = useState<"login" | "signup">(initialTab);
  const loginRef = useRef<HTMLFormElement>(null);
  const signupRef = useRef<HTMLFormElement>(null);
  // React reinicia el formulario tras cada envío: conservamos lo escrito (menos la contraseña).
  const [saved, setSaved] = useState<{ email: string; full_name: string }>({ email: "", full_name: "" });
  const remember = (fd: FormData) => setSaved((s) => ({ email: String(fd.get("email") ?? s.email), full_name: String(fd.get("full_name") ?? s.full_name) }));
  const [loginState, loginAction, loginPending] = useActionState(async (prev: FormState, fd: FormData) => { remember(fd); return signInCustomer(prev, fd); }, initialFormState);
  const [signupState, signupAction, signupPending] = useActionState(async (prev: FormState, fd: FormData) => { remember(fd); return signUpCustomer(prev, fd); }, initialFormState);
  useFocusFirstError(loginRef, loginState);
  useFocusFirstError(signupRef, signupState);
  const pending = loginPending || signupPending;

  return (
    <main className="auth auth--site" id="contenido">
      <div className="auth__card">
        <SiteImg src="/assets/web/logo.png" alt="Allister Eyewear" width={1117} height={360} sizes="140px" eager />
        <h1 className="h3">Mi cuenta</h1>

        {/* Control segmentado (no pestañas ARIA: no hay navegación con flechas que prometer). */}
        <div className="ctabs" role="group" aria-label="Acceso">
          <button type="button" aria-pressed={tab === "login"} className={tab === "login" ? "is-on" : ""} onClick={() => setTab("login")} disabled={pending}>Entrar</button>
          <button type="button" aria-pressed={tab === "signup"} className={tab === "signup" ? "is-on" : ""} onClick={() => setTab("signup")} disabled={pending}>Crear cuenta</button>
        </div>

        <p className="muted">
          {tab === "login"
            ? "Entra para ver tus pedidos. Aun así puedes comprar sin registrarte."
            : "Crea tu cuenta para seguir tus pedidos. Comprar sin registro sigue disponible."}
        </p>

        {error === "login" ? <Banner tone="error">No pudimos iniciar sesión. Intenta de nuevo.</Banner> : null}

        {tab === "login" ? (
          <form ref={loginRef} action={loginAction} className="login" noValidate>
            <input type="hidden" name="next" value={next ?? ""} />
            <input type="text" name="website" tabIndex={-1} autoComplete="off" className="sr-only" aria-hidden="true" />
            <Field label="Correo" name="email" error={loginState.fieldErrors?.email}><Input name="email" type="email" autoComplete="email" inputMode="email" spellCheck={false} defaultValue={saved.email} required error={loginState.fieldErrors?.email} /></Field>
            <Field label="Contraseña" name="password" error={loginState.fieldErrors?.password}><Input name="password" type="password" autoComplete="current-password" required error={loginState.fieldErrors?.password} /></Field>
            {loginState.status === "error" && loginState.message ? <Banner tone="error">{loginState.message}</Banner> : null}
            <Btn type="submit" loading={loginPending} className="w-full">Entrar</Btn>
          </form>
        ) : (
          <form ref={signupRef} action={signupAction} className="login" noValidate>
            <input type="hidden" name="next" value={next ?? ""} />
            <input type="text" name="website" tabIndex={-1} autoComplete="off" className="sr-only" aria-hidden="true" />
            <Field label="Nombre y apellido" name="full_name" error={signupState.fieldErrors?.full_name}><Input name="full_name" autoComplete="name" defaultValue={saved.full_name} required error={signupState.fieldErrors?.full_name} /></Field>
            <Field label="Correo" name="email" error={signupState.fieldErrors?.email}><Input name="email" type="email" autoComplete="email" inputMode="email" spellCheck={false} defaultValue={saved.email} required error={signupState.fieldErrors?.email} /></Field>
            <Field label="Contraseña" name="password" hint="Mínimo 8 caracteres." error={signupState.fieldErrors?.password}><Input name="password" type="password" autoComplete="new-password" required error={signupState.fieldErrors?.password} /></Field>
            {signupState.status === "error" && signupState.message ? <Banner tone="error">{signupState.message}</Banner> : null}
            {signupState.status === "success" && signupState.message ? <Banner tone="success">{signupState.message}</Banner> : null}
            <Btn type="submit" loading={signupPending} className="w-full">Crear cuenta</Btn>
          </form>
        )}

        <p className="muted">¿Compraste sin cuenta? <Link href="/pedido" className="link-underline">Sigue tu pedido con el número y correo.</Link></p>
        <a href="/coleccion" className="link-underline">Volver a la tienda</a>
      </div>
    </main>
  );
}