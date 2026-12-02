import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'
import { WASM_DIR } from './face-tracker'

/**
 * Fondo borroso: la cámara solo muestra nítida a la persona y todo lo demás
 * se difumina y oscurece. Se segmenta con el modelo "selfie segmenter" de
 * MediaPipe (~250 KB), que corre en el navegador: el video no sale del equipo.
 */
const MODEL_PATH = '/models/mediapipe/selfie_segmenter.tflite'

/**
 * Ancho al que se segmenta. El modelo trabaja a 256x256 por dentro, así que
 * darle más píxeles no mejora la máscara y sí cuesta tiempo por cuadro.
 */
const SEG_WIDTH = 256

/**
 * El fondo se desenfoca a un cuarto de resolución y luego se estira: el
 * desenfoque cuesta 16 veces menos y, como de todos modos va borroso, no se
 * nota. blur(4px) a 1/4 equivale a ~16 px en el tamaño real.
 */
const BG_SCALE = 0.25
const BG_FILTER = 'blur(4px) brightness(0.72) saturate(0.85)'

/** Suavizado del borde de la máscara, en píxeles del video. */
const EDGE_BLUR = 'blur(2px)'

/**
 * Índice de la máscara de la persona en `confidenceMasks`. El selfie segmenter
 * entrega una máscara por clase: [fondo, persona].
 */
const PERSON_MASK = 1

let segmenterPromise: Promise<ImageSegmenter> | null = null

/** Carga perezosa y compartida del segmentador, en modo video. */
export function loadPersonSegmenter(): Promise<ImageSegmenter> {
  segmenterPromise ??= (async () => {
    const fileset = await FilesetResolver.forVisionTasks(WASM_DIR)
    return ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    })
  })().catch((e) => {
    // Sin esto, un fallo de red deja la promesa en caché y no se puede reintentar.
    segmenterPromise = null
    throw e
  })
  return segmenterPromise
}

function ctx2d(canvas: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings) {
  const c = canvas.getContext('2d', opts)
  if (!c) throw new Error('El navegador no permite dibujar en un lienzo 2D.')
  return c
}

function fit(canvas: HTMLCanvasElement, w: number, h: number) {
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
}

/**
 * Compone cada cuadro de la cámara en un lienzo: el fondo borroso y encima la
 * persona nítida, recortada por la máscara de segmentación. Los lienzos de
 * trabajo se reutilizan cuadro a cuadro para no reservar memoria en el bucle.
 */
export class BackgroundBlur {
  /** Video reducido, lo que ve el segmentador. */
  private seg = document.createElement('canvas')
  private segCtx = ctx2d(this.seg, { willReadFrequently: true })
  /** Máscara de persona a la resolución del segmentador, como canal alfa. */
  private mask = document.createElement('canvas')
  private maskCtx = ctx2d(this.mask)
  private maskData: ImageData | null = null
  /** Fondo desenfocado a baja resolución. */
  private bg = document.createElement('canvas')
  private bgCtx = ctx2d(this.bg)
  /** Persona nítida ya recortada, a resolución del video. */
  private person = document.createElement('canvas')
  private personCtx = ctx2d(this.person)
  private hasMask = false

  constructor(private segmenter: ImageSegmenter) {}

  /**
   * Dibuja en `out` el cuadro listo para mostrar. Con `blur` apagado copia el
   * video tal cual, así el resto del probador (lentes, foto guardada) siempre
   * lee del mismo lienzo.
   */
  compose(out: HTMLCanvasElement, video: HTMLVideoElement, timestampMs: number, blur: boolean) {
    const vw = video.videoWidth
    const vh = video.videoHeight
    if (!vw || !vh) return
    fit(out, vw, vh)
    const octx = ctx2d(out)
    octx.globalCompositeOperation = 'source-over'
    octx.filter = 'none'

    if (!blur) {
      octx.drawImage(video, 0, 0, vw, vh)
      return
    }

    this.updateMask(video, timestampMs)

    // 1) Fondo: borroso y un poco más oscuro, para que la persona resalte.
    //    Se dibuja con un margen porque el desenfoque deja transparentes los
    //    bordes del lienzo, y eso se vería como un marco negro.
    const bw = Math.max(1, Math.round(vw * BG_SCALE))
    const bh = Math.max(1, Math.round(vh * BG_SCALE))
    fit(this.bg, bw, bh)
    const pad = 8
    this.bgCtx.filter = BG_FILTER
    this.bgCtx.drawImage(video, -pad, -pad, bw + pad * 2, bh + pad * 2)
    this.bgCtx.filter = 'none'
    octx.imageSmoothingEnabled = true
    octx.drawImage(this.bg, 0, 0, bw, bh, 0, 0, vw, vh)

    if (!this.hasMask) return

    // 2) Persona: la máscara chica se estira con interpolación y un leve
    //    desenfoque para que el borde no salga dentado; luego el video nítido
    //    se pinta solo donde la máscara tiene alfa.
    fit(this.person, vw, vh)
    const pctx = this.personCtx
    pctx.globalCompositeOperation = 'source-over'
    pctx.clearRect(0, 0, vw, vh)
    pctx.imageSmoothingEnabled = true
    pctx.filter = EDGE_BLUR
    pctx.drawImage(this.mask, 0, 0, this.mask.width, this.mask.height, 0, 0, vw, vh)
    pctx.filter = 'none'
    pctx.globalCompositeOperation = 'source-in'
    pctx.drawImage(video, 0, 0, vw, vh)
    pctx.globalCompositeOperation = 'source-over'

    octx.drawImage(this.person, 0, 0)
  }

  /** Segmenta el cuadro a resolución reducida y deja la máscara en `this.mask`. */
  private updateMask(video: HTMLVideoElement, timestampMs: number) {
    const sw = SEG_WIDTH
    const sh = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * SEG_WIDTH))
    fit(this.seg, sw, sh)
    this.segCtx.drawImage(video, 0, 0, sw, sh)

    const result = this.segmenter.segmentForVideo(this.seg, timestampMs)
    try {
      const masks = result.confidenceMasks
      const m = masks?.[Math.min(PERSON_MASK, (masks?.length ?? 1) - 1)]
      if (!m) return
      const mw = m.width
      const mh = m.height
      const conf = m.getAsFloat32Array()
      if (conf.length !== mw * mh) return

      fit(this.mask, mw, mh)
      if (!this.maskData || this.maskData.width !== mw || this.maskData.height !== mh) {
        this.maskData = this.maskCtx.createImageData(mw, mh)
        // Solo cambia el alfa cuadro a cuadro; el color se fija una vez.
        this.maskData.data.fill(255)
      }
      const px = this.maskData.data
      for (let i = 0, n = conf.length; i < n; i++) px[i * 4 + 3] = conf[i] * 255
      this.maskCtx.putImageData(this.maskData, 0, 0)
      this.hasMask = true
    } finally {
      result.close()
    }
  }
}
