import Link from "next/link";
import { ArrowIcon } from "@/components/ui";

/** Pedido inexistente o enlace con token inválido: se explica sin revelar cuál de los dos. */
export default function OrderNotFound() {
  return (
    <main id="contenido" className="page page--inner">
      <section className="section section--top">
        <div className="container container--narrow empty">
          <p className="eyebrow"><span className="eyebrow__dot" />Pedido</p>
          <h1 className="h2">No encontramos <em>este pedido.</em></h1>
          <p className="muted">El enlace puede estar incompleto o haber vencido. Búscalo con el número de pedido y el correo de la compra.</p>
          <Link href="/pedido" className="btn btn--dark"><span>Seguir mi pedido</span><i className="btn__icon"><ArrowIcon /></i></Link>
          <a href="/contacto" className="link-underline">¿Necesitas ayuda? Escríbenos</a>
        </div>
      </section>
    </main>
  );
}
