import { FaceLandmarker, FilesetResolver, type FaceLandmarkerResult } from '@mediapipe/tasks-vision'

import { MODEL_PATH, WASM_DIR } from './assets'

export { MODEL_PATH, WASM_DIR }

/** Las selfies suelen salir de a dos o tres: a todos les tocan lentes. */
export const MAX_FACES = 3

let landmarkerPromise: Promise<FaceLandmarker> | null = null

/** Carga perezosa y compartida: el modelo pesa ~3,6 MB, se trae una sola vez. */
export function loadFaceLandmarker(): Promise<FaceLandmarker> {
  landmarkerPromise ??= (async () => {
    const fileset = await FilesetResolver.forVisionTasks(WASM_DIR)
    const lm = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numFaces: MAX_FACES,
      // La matriz de transformación es lo que orienta los lentes en 3D.
      outputFacialTransformationMatrixes: true,
      outputFaceBlendshapes: false,
    })
    // Calentado: la primera detección compila los shaders de la GPU (0,4 s en
    // un teléfono, segundos sin GPU). Hacerla aquí, sobre un cuadro negro, la
    // saca del primer cuadro de la cámara y se solapa con el permiso.
    try {
      const c = document.createElement('canvas')
      c.width = c.height = 64
      lm.detectForVideo(c, performance.now())
    } catch {
      // Si falla, se compila en el primer cuadro real como antes.
    }
    return lm
  })().catch((e) => {
    // Sin esto, un fallo de red deja la promesa en caché y no se puede reintentar.
    landmarkerPromise = null
    throw e
  })
  return landmarkerPromise
}

/** Esquinas externas de los ojos en la malla canónica de MediaPipe. */
const EYE_OUTER_RIGHT = 33
const EYE_OUTER_LEFT = 263
/** Sienes en la malla de MediaPipe: dan el ancho real de la cabeza. */
const TEMPLE_RIGHT = 127
const TEMPLE_LEFT = 356

export type Point2 = { x: number; y: number }

/** Caja en coordenadas de imagen normalizadas (0..1). */
export type Box = { x: number; y: number; w: number; h: number }

export type FacePose = {
  /** Matriz 4x4 (column-major) de la cara canónica al espacio de la cámara. */
  matrix: number[]
  /** Esquinas externas de los ojos en coordenadas de imagen (0..1). */
  eyes: { right: Point2; left: Point2 } | null
  /** Sienes en coordenadas de imagen (0..1): el ancho de la cara de esta persona. */
  temples: { right: Point2; left: Point2 } | null
  /** Caja que envuelve los 478 puntos de la cara (0..1). */
  bbox: Box | null
}

function boxOf(lm: Array<{ x: number; y: number }> | undefined): Box | null {
  if (!lm?.length) return null
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0
  for (const q of lm) {
    if (q.x < x0) x0 = q.x
    if (q.y < y0) y0 = q.y
    if (q.x > x1) x1 = q.x
    if (q.y > y1) y1 = q.y
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Pose de todas las caras del cuadro, en el orden de MediaPipe. */
export function readFaces(result: FaceLandmarkerResult): FacePose[] {
  return (result.facialTransformationMatrixes ?? []).map((m, i) => {
    const lm = result.faceLandmarks?.[i]
    const a = lm?.[EYE_OUTER_RIGHT]
    const b = lm?.[EYE_OUTER_LEFT]
    const tr = lm?.[TEMPLE_RIGHT]
    const tl = lm?.[TEMPLE_LEFT]
    return {
      matrix: m.data,
      eyes: a && b ? { right: { x: a.x, y: a.y }, left: { x: b.x, y: b.y } } : null,
      temples: tr && tl ? { right: { x: tr.x, y: tr.y }, left: { x: tl.x, y: tl.y } } : null,
      bbox: boxOf(lm),
    }
  })
}

/**
 * Encuadre de privacidad: la caja mínima que contiene todas las caras, con
 * margen para pelo y hombros, recortada al cuadro. Lo que queda fuera de esta
 * caja no se muestra ni se guarda ni se sube: solo la persona, no el fondo.
 *
 * `aspectPx` (ancho/alto en píxeles) fuerza la proporción del recorte para
 * que encaje en el escenario sin deformar. Como las cajas van en coordenadas
 * normalizadas (0..1) de una imagen que rara vez es cuadrada, la proporción
 * se convierte con el tamaño real de la imagen.
 */
export function focusBox(faces: Array<{ bbox: Box | null }>, aspectPx: number, imgW: number, imgH: number): Box | null {
  const boxes = faces.map((f) => f.bbox).filter((b): b is Box => !!b)
  if (!boxes.length || !imgW || !imgH) return null
  const aspect = aspectPx * (imgH / imgW)
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0
  for (const b of boxes) {
    x0 = Math.min(x0, b.x)
    y0 = Math.min(y0, b.y)
    x1 = Math.max(x1, b.x + b.w)
    y1 = Math.max(y1, b.y + b.h)
  }
  const fw = x1 - x0
  const fh = y1 - y0
  // Margen: 55% a los lados, 90% arriba (pelo), 45% abajo (mentón y cuello).
  let cx0 = x0 - fw * 0.55
  let cx1 = x1 + fw * 0.55
  let cy0 = y0 - fh * 0.9
  let cy1 = y1 + fh * 0.45
  // Ajustar a la proporción pedida, creciendo (nunca cortando la cara).
  let w = cx1 - cx0
  let h = cy1 - cy0
  if (w / h < aspect) {
    const nw = h * aspect
    cx0 -= (nw - w) / 2
    cx1 += (nw - w) / 2
    w = nw
  } else {
    const nh = w / aspect
    cy0 -= (nh - h) / 2
    cy1 += (nh - h) / 2
    h = nh
  }
  // Recortar al cuadro manteniendo tamaño cuando se pueda.
  if (w > 1) { w = 1; h = w / aspect }
  if (h > 1) { h = 1; w = h * aspect }
  const x = Math.min(Math.max(cx0, 0), 1 - w)
  const y = Math.min(Math.max(cy0, 0), 1 - h)
  return { x, y, w, h }
}

let imageLandmarkerPromise: Promise<FaceLandmarker> | null = null

/**
 * Detector en modo IMAGEN, para el modo foto: se usa una vez por foto, en el
 * navegador, antes de que la imagen salga del equipo.
 */
export function loadFaceLandmarkerForImages(): Promise<FaceLandmarker> {
  imageLandmarkerPromise ??= (async () => {
    const fileset = await FilesetResolver.forVisionTasks(WASM_DIR)
    return FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
      runningMode: 'IMAGE',
      numFaces: MAX_FACES,
      outputFacialTransformationMatrixes: false,
      outputFaceBlendshapes: false,
    })
  })().catch((e) => {
    imageLandmarkerPromise = null
    throw e
  })
  return imageLandmarkerPromise
}

/**
 * Recorta una foto a la zona de la(s) cara(s). Devuelve null si no hay cara:
 * en ese caso la foto no debe subirse.
 */
export async function cropToFaces(bitmap: ImageBitmap, aspect = 3 / 4): Promise<{ canvas: HTMLCanvasElement; faces: number } | null> {
  const landmarker = await loadFaceLandmarkerForImages()
  const result = landmarker.detect(bitmap)
  const faces = (result.faceLandmarks ?? []).map((lm) => ({ bbox: boxOf(lm) }))
  const box = focusBox(faces, aspect, bitmap.width, bitmap.height)
  if (!box) return null
  const sx = Math.round(box.x * bitmap.width)
  const sy = Math.round(box.y * bitmap.height)
  const sw = Math.round(box.w * bitmap.width)
  const sh = Math.round(box.h * bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  canvas.getContext('2d')!.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh)
  return { canvas, faces: faces.length }
}

// Livianas, sin MediaPipe: viven en camera.ts para que la página las use sin
// cargar el detector. Se reexportan aquí por compatibilidad.
export { openCamera, stopStream } from './camera'
