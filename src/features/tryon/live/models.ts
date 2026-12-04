import type { LiveModel } from './ui/live-tryon'
import type { Stamp } from './stamp'

/**
 * Modelo 3D del probador en vivo, sacado del propio producto.
 *
 * El .glb sale de `products.model_3d_url` (lo llena scripts/meshy-3d.mjs) o,
 * mientras se prueba en local, de local-models.json. Convenciones del archivo:
 *  - Lentes mirando hacia +Z, patillas hacia -Z, Y arriba.
 *  - Centrados en el origen; la escala real da igual, la escena lo normaliza
 *    por su ancho (ver DEFAULT_FIT en fit.ts).
 *  - .glb con texturas embebidas (meshopt), idealmente bajo 4 MB.
 * Con `?calibrar=1` en la URL aparecen los controles de calce para afinarlo.
 */
export function liveModelFor(
  product: { slug: string; name: string; color_label: string | null; price_clp: number },
  url: string | null,
): LiveModel | null {
  if (!url) return null
  const stamp: Stamp = { name: product.name, color: product.color_label, price: product.price_clp }
  // Sin color de marco forzado: el .glb ya trae la textura de la foto real.
  return { id: product.slug, name: product.name, url, stamp, marco: null }
}
