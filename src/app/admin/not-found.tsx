import Link from "next/link";
import { EmptyState, btn } from "@/features/admin/ui/page";

/** 404 dentro del panel: se queda en el marco del admin con una salida clara. */
export default function AdminNotFound() {
  return (
    <EmptyState title="No encontramos esta página del panel" action={<><Link href="/admin" className={btn.primary}>Ir al inicio</Link><Link href="/admin/pedidos" className={btn.secondary}>Ver pedidos</Link></>}>
      Puede que el pedido, producto o cliente ya no exista o que el enlace esté incompleto.
    </EmptyState>
  );
}
