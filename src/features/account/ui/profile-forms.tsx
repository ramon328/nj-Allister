"use client";
import { useActionState, useRef } from "react";
import { Banner, Btn, Field, Input, useFocusFirstError } from "@/components/ui";
import { initialFormState } from "@/lib/form-state";
import { changePassword, updateProfile } from "../actions";

/** Datos personales: nombre y teléfono editables; el correo se muestra pero no se cambia aquí. */
export function ProfileForm({ fullName, phone, email }: { fullName: string; phone: string; email: string }) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(updateProfile, initialFormState);
  useFocusFirstError(ref, state);
  return (
    <form ref={ref} action={action} className="acct-form" noValidate>
      <Field label="Nombre y apellido" name="full_name" error={state.fieldErrors?.full_name}>
        <Input name="full_name" autoComplete="name" defaultValue={fullName} required maxLength={80} error={state.fieldErrors?.full_name} />
      </Field>
      <Field label="Teléfono" name="phone" hint="Opcional. Formato chileno: +56 9 1234 5678." error={state.fieldErrors?.phone}>
        <Input name="phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="+56 9 1234 5678" defaultValue={phone} maxLength={20} error={state.fieldErrors?.phone} />
      </Field>
      <div className="field-group">
        <label htmlFor="acct-email" className="field-label">Correo</label>
        <input id="acct-email" className="input acct-form__ro" value={email} readOnly aria-describedby="acct-email-msg" />
        <p id="acct-email-msg" className="field-msg">Es tu usuario para entrar. Si necesitas cambiarlo, escríbenos.</p>
      </div>
      {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
      {state.status === "success" && state.message ? <Banner tone="success">{state.message}</Banner> : null}
      <Btn type="submit" loading={pending}>Guardar cambios</Btn>
    </form>
  );
}

/** Cambio de contraseña con la actual (si la cuenta tiene una) + nueva confirmada. */
export function PasswordForm({ hasPassword, email }: { hasPassword: boolean; email: string }) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(changePassword, initialFormState);
  useFocusFirstError(ref, state);
  return (
    <form ref={ref} action={action} className="acct-form" noValidate>
      <input type="text" name="username" autoComplete="username" className="sr-only" tabIndex={-1} aria-hidden="true" readOnly value={email} />
      {hasPassword ? (
        <Field label="Contraseña actual" name="current_password" error={state.fieldErrors?.current_password}>
          <Input name="current_password" type="password" autoComplete="current-password" required error={state.fieldErrors?.current_password} />
        </Field>
      ) : (
        <p className="muted">Entras con Google: crea una contraseña si también quieres entrar con tu correo.</p>
      )}
      <Field label="Nueva contraseña" name="password" hint="Mínimo 8 caracteres." error={state.fieldErrors?.password}>
        <Input name="password" type="password" autoComplete="new-password" required minLength={8} error={state.fieldErrors?.password} />
      </Field>
      <Field label="Repite la nueva contraseña" name="confirm" error={state.fieldErrors?.confirm}>
        <Input name="confirm" type="password" autoComplete="new-password" required error={state.fieldErrors?.confirm} />
      </Field>
      {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
      {state.status === "success" && state.message ? <Banner tone="success">{state.message}</Banner> : null}
      <Btn type="submit" variant="ghost" loading={pending}>Cambiar contraseña</Btn>
    </form>
  );
}
