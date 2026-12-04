import SiteLayout from "./(site)/layout";
import SiteNotFound from "./(site)/not-found";

/**
 * 404 de rutas que no existen (fuera de cualquier segmento): misma página que la tienda,
 * con header, carro y pie. Sin esto Next mostraba su 404 genérica en inglés.
 */
export default function NotFound() {
  return (
    <SiteLayout>
      <SiteNotFound />
    </SiteLayout>
  );
}
