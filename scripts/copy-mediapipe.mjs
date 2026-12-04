// Copia el runtime WASM de MediaPipe a public/. Son ~23 MB: se copian en cada
// build desde node_modules en vez de vivir en el repo. Van en una carpeta con
// la versión del paquete (la misma que lee next.config.ts) para poder servirlos
// con caché inmutable: al actualizar MediaPipe cambia la ruta.
import { cp, mkdir, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'

const SRC = 'node_modules/@mediapipe/tasks-vision/wasm'
const ROOT = 'public/vendor/mediapipe'
const FILES = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_nosimd_internal.js',
  'vision_wasm_nosimd_internal.wasm',
]

if (!existsSync(SRC)) {
  console.error(`[mediapipe] falta ${SRC}: ¿se instalaron las dependencias?`)
  process.exit(1)
}

const { version } = JSON.parse(await readFile('node_modules/@mediapipe/tasks-vision/package.json', 'utf8'))
const DEST = `${ROOT}/${version}`
// Sin restos de otras versiones: son 23 MB cada una.
await rm(ROOT, { recursive: true, force: true })
await mkdir(DEST, { recursive: true })
for (const f of FILES) {
  await cp(`${SRC}/${f}`, `${DEST}/${f}`)
}
console.log(`[mediapipe] ${FILES.length} archivos copiados a ${DEST}`)
