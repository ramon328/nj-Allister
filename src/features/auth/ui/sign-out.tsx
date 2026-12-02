"use client";
import { useTransition } from "react";
import { signOutCustomer } from "../customer-actions";

export function SignOutButton() {
  const [pending] = useTransition();
  return (
    <form action={signOutCustomer}>
      <button type="submit" className="link-underline" disabled={pending}>Cerrar sesión</button>
    </form>
  );
}