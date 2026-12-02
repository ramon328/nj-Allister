// Rutas y precarga de lo crítico para encender la cámara, sin importar
// MediaPipe ni three.js: la página del probador lo usa apenas queda quieta,
// sin esperar a que baje el motor (engine.ts).

// Rutas propias: la CSP del sitio no permite cargar scripts ni datos de terceros.
// El WASM lo copia scripts/copy-mediapipe.mjs en cada build, en una carpeta
// con la versión del paquete (así se puede guardar en caché para siempre).
export const WASM_DIR = `/vendor/mediapipe/${process.env.NEXT_PUBLIC_MEDIAPIPE_VERSION}`
// Sin el submodelo de expresiones (face_blendshapes, 955 KB): no se usan y
// MediaPipe igual lo ejecutaba en cada cuadro. Nombre nuevo porque /models
// va con caché inmutable. Medido: −0,83 MB y 11–15 ms por cuadro en vez de 18–21.
export const MODEL_PATH = '/models/mediapipe/face_landmarker_sin_expresiones.task'

let criticos: Promise<void> | null = null

/**
 * Baja a la caché del navegador el WASM de MediaPipe y el modelo de la cara
 * (~6 MB comprimidos), sin instanciar nada. Solo la variante con SIMD: la
 * otra no la pidió ningún navegador en las pruebas.
 */
export function prefetchCriticos(): Promise<void> {
  const warm = (url: string) => fetch(url, { priority: 'low' }).then((r) => r.arrayBuffer()).then(() => undefined)
  criticos ??= Promise.all([
    warm(`${WASM_DIR}/vision_wasm_internal.js`),
    warm(`${WASM_DIR}/vision_wasm_internal.wasm`),
    warm(MODEL_PATH),
  ])
    .then(() => undefined)
    .catch(() => {
      // Es solo una precarga: si falla, la carga real lo vuelve a intentar.
      criticos = null
    })
  return criticos
}
