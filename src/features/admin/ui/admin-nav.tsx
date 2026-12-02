"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "@/features/auth/actions";
import type { AppRole } from "@/lib/supabase/database.types";

const ROLE_LABEL: Record<AppRole, string> = { superadmin: "Superadmin", admin: "Administrador", customer: "Cliente" };

const LINKS = [
  { href: "/admin", label: "Resumen" },
  { href: "/admin/pedidos", label: "Pedidos" },
  { href: "/admin/pagos", label: "Pagos" },
  { href: "/admin/productos", label: "Productos" },
  { href: "/admin/colecciones", label: "Colecciones" },
  { href: "/admin/contenido", label: "Personalizar tienda" },
  { href: "/admin/canales", label: "Canales y seguimiento" },
  { href: "/admin/descuentos", label: "Descuentos" },
  { href: "/admin/correo", label: "Correo" },
  { href: "/admin/configuracion", label: "Configuración" },
];

export function AdminNav({ role, email }: { role: AppRole; email: string }) {
  const path = usePathname();
  return (
    <aside className="anav">
      <Link href="/" className="anav__brand"><img src="/assets/web/logo.png" alt="Allister Eyewear" width={140} height={54} /></Link>
      <nav className="anav__links" aria-label="Administración">
        {LINKS.map((l) => {
          const on = path === l.href || (l.href !== "/admin" && path.startsWith(l.href));
          return <a key={l.href} href={l.href} className={on ? "is-on" : ""} aria-current={on ? "page" : undefined}>{l.label}</a>;
        })}
      </nav>
      <div className="anav__foot">
        <p title={email}><strong>{email}</strong><br /><small>{ROLE_LABEL[role] ?? role}</small></p>
        <form action={signOut}><button type="submit" className="link-underline">Salir</button></form>
      </div>
    </aside>
  );
}
