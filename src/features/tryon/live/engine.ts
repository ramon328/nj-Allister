import { prefetchCriticos } from './assets'
import { loadCanonicalFace } from './face-mesh'
import { HDRI_URL } from './environment'
import { prefetchGlassesModel } from './glasses-scene'

/**
 * Todo lo pesado del probador en vivo (three.js, MediaPipe) en un solo módulo
 * que se importa aparte (`import('./engine')`): la página abre al instante y
 * esto baja por detrás. Antes viajaba en el JS de la página y cada clic a un
 * lente esperaba ~1 MB de código antes de mostrar nada.
 */
export { focusBox, loadFaceLandmarker, readFaces } from './face-tracker'
export { BackgroundBlur, loadPersonSegmenter } from './background-blur'
export { GlassesScene, prefetchGlassesModel } from './glasses-scene'

let assetsPromise: Promise<void> | null = null

/**
 * Deja en la caché del navegador todo lo del probador, sin instanciar nada:
 * así no ocupa memoria de GPU en el teléfono si la persona nunca enciende la
 * cámara, y cuando la enciende ya está bajado. Orden por importancia, para no
 * repartir el ancho de banda: primero lo que enciende la cámara (WASM y
 * modelo de la cara), después el .glb del lente y al final la luz de estudio.
 */
export function prefetchTryOnAssets(glb?: string | null) {
  // Fuera de la promesa compartida: cada color que se elija trae su .glb.
  const lente = glb ? prefetchCriticos().then(() => prefetchGlassesModel(glb)) : Promise.resolve()
  assetsPromise ??= (async () => {
    await Promise.all([prefetchCriticos(), loadCanonicalFace().then(() => undefined), lente])
    // La luz de estudio va al final: la escena parte con una sala gris.
    await fetch(HDRI_URL, { priority: 'low' }).then((r) => r.arrayBuffer())
  })().catch(() => {
    // Es solo una precarga: si falla, la carga real lo vuelve a intentar.
    assetsPromise = null
  })
  return assetsPromise
}
