import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
// Los .glb van comprimidos sin pérdida con meshopt (scripts/glb-meshopt.mjs).
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { FacePose, Point2 } from './face-tracker'
import { buildOccluderGeometry, buildOccluderMaterial, buildSkullOccluder, loadCanonicalFace, type CanonicalFace } from './face-mesh'
import { MatrixSmoother, OneEuro } from './smoothing'
import { loadHdriEnvironment, mirrorStudioEnvironment, roomEnvironment } from './environment'
import { ajustarMarco, prepararLente, type MarcoFicha } from './lens'
import { DEFAULT_FIT, type FitSettings } from './fit'

/**
 * MediaPipe entrega la pose de la cara asumiendo una cámara en perspectiva con
 * este campo de visión vertical. Cambiarlo desalinea el calce.
 */
const MEDIAPIPE_FOV = 63

export { DEFAULT_FIT, type FitSettings }

/**
 * Centro de los ojos en la cara canónica. El origen de esa malla cae cerca de
 * la nariz, así que los ajustes se miden desde aquí: offsetY 0 es "a la altura
 * de los ojos", que es lo que uno espera al calibrar.
 */
const CANON_EYE_CENTER = new THREE.Vector3(0, 2.664, 3.173)

type Slot = {
  head: THREE.Group
  holder: THREE.Group
  occluder: THREE.Mesh
  /** Un filtro por cara: sin esto los lentes tiemblan con el ruido del rastreo. */
  smoother: MatrixSmoother
  eyeFilters: [OneEuro, OneEuro, OneEuro, OneEuro]
  /** Centro de ojos de la persona que sigue este slot, en coords de imagen (0..1). */
  anchor: THREE.Vector2 | null
  /**
   * Ancho de la cabeza de esta persona respecto de la cara estándar, a igual
   * distancia entre ojos (1 = proporción estándar). Null hasta medirla.
   */
  ancho: number | null
}

/**
 * Ajuste al ancho de la cara. La escala de la cabeza se calibra con los ojos,
 * así que sin esto los lentes medían siempre lo mismo respecto de los ojos: en
 * una cara ancha quedaban angostos y no llegaban a las sienes. Se mide el
 * ancho sien a sien de la persona contra el de la cara estándar en la misma
 * pose y los lentes se escalan por esa proporción.
 */
const ANCHO_MIN = 0.88
const ANCHO_MAX = 1.3
/** Suavizado por cuadro: el ancho de una cabeza no cambia; el ruido sí. */
const ANCHO_SUAVE = 0.06
/** Solo se mide de frente: girada, una sien queda tapada y la malla la inventa. */
const ANCHO_GIRO_MAX = THREE.MathUtils.degToRad(22)

/**
 * Máxima distancia (en coords normalizadas) entre el ancla de un slot y el
 * centro de una cara para considerar que es la misma persona de un cuadro a
 * otro. En 33 ms una cara no se mueve más de ~0,15; el margen aguanta giros
 * rápidos y evita que un slot "secuestre" a alguien que recién entra lejos.
 */
const MAX_TRACK_DIST = 0.55

/** Centro con el que se identifica a una persona: el punto medio de los ojos. */
function faceCenter(f: FacePose): THREE.Vector2 | null {
  if (f.eyes) return new THREE.Vector2((f.eyes.right.x + f.eyes.left.x) / 2, (f.eyes.right.y + f.eyes.left.y) / 2)
  const b = f.bbox
  return b ? new THREE.Vector2(b.x + b.w / 2, b.y + b.h / 2) : null
}

export class GlassesScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(MEDIAPIPE_FOV, 1, 1, 1000)
  /** Un par de lentes por cara detectada. */
  private slots: Slot[] = []
  /** Modelo ya normalizado; cada cara usa un clon que comparte geometría y material. */
  private prototype: THREE.Object3D | null = null
  private fit: FitSettings = { ...DEFAULT_FIT }
  private tmp = new THREE.Vector3()
  private tmp2 = new THREE.Vector3()
  private viewport = new THREE.Vector2(1, 1)
  private canonical: CanonicalFace | null = null
  private occluderGeometry: THREE.BufferGeometry | null = null
  private occluderMaterial: THREE.Material | null = null
  private tmp3 = new THREE.Vector3()
  private mA = new THREE.Matrix4()
  private mB = new THREE.Matrix4()
  private environment: THREE.Texture | null = null
  private disposed = false
  private autoAncho = true
  private hemi!: THREE.HemisphereLight
  private key!: THREE.DirectionalLight
  private envBase = 0.8
  private envScale = 1
  private probe: { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null; last: number } | null = null
  /** El prototipo cargado de un .glb vive en la caché compartida y no se destruye con la escena. */
  private prototypeOwned = false
  /** Distingue la última carga pedida: si el usuario cambia de color a mitad de una descarga, gana la última. */
  private loadSeq = 0

  constructor(canvas: HTMLCanvasElement) {
    // preserveDrawingBuffer: sin esto el lienzo se descarta tras componer el
    // cuadro y "Guardar foto" saldría sin los lentes.
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    // ACES comprime los brillos del acetato y el metal como una cámara real;
    // sin tono, los reflejos del entorno saturan a blanco puro.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.0
    // Sin sombras: no hay suelo que las reciba y cuestan un pase entero por cuadro.
    this.renderer.shadowMap.enabled = false

    // La matriz de MediaPipe ya viene en el espacio de la cámara: la cámara se
    // queda en el origen y no se toca.
    this.camera.position.set(0, 0, 0)

    // Luz suave de relleno más una direccional desde arriba-delante, que es la
    // que dibuja el brillo alargado en el borde superior de la montura.
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x404060, 0.5)
    this.scene.add(this.hemi)
    this.key = new THREE.DirectionalLight(0xffffff, 1.1)
    this.key.position.set(1, 1.4, 2)
    this.scene.add(this.key)
    // Contraluz desde atrás-arriba: perfila el canto del marco y las patillas,
    // que sin él se funden con el pelo.
    const rim = new THREE.DirectionalLight(0xffffff, 0.5)
    rim.position.set(-0.6, 1.5, -2)
    this.scene.add(rim)

    // Entorno de estudio: da a los cristales y al acetato reflejos con forma.
    // Sin esto los materiales se ven planos y el montaje canta. Intensidad 1:
    // los materiales ya traen envMapIntensity 1 y el tono ACES contiene el resto.
    // Sala gris al instante; en cuanto baja el HDRI de cielo (misma receta que
    // el visor de Meshy) lo reemplaza: reflejos reales en cristal y metal.
    this.environment = roomEnvironment(this.renderer)
    this.scene.environment = this.environment
    this.scene.environmentIntensity = 0.8
    // Los cristales espejados reflejan un estudio propio (degradado + softboxes,
    // ver tuneGlassesMaterials): con el HDRI, casi todo oscuro, salían marrones.
    mirrorEnvironment = mirrorStudioEnvironment(this.renderer)
    void loadHdriEnvironment(this.renderer).then((tex) => {
      if (!tex || this.disposed) { tex?.dispose(); return }
      this.environment?.dispose()
      this.environment = tex
      this.scene.environment = tex
      // El estudio HDRI es mucho más luminoso que la sala: a 0.8 el metal
      // dorado salía lavado sobre la cara real.
      this.envBase = 0.55
      this.scene.environmentIntensity = this.envBase * this.envScale
    })
  }

  /** Carga la malla facial que hace de oclusor. Sin ella el filtro igual corre. */
  async loadFaceMesh(): Promise<void> {
    const canon = await loadCanonicalFace()
    this.canonical = canon
    this.occluderGeometry = buildOccluderGeometry(canon)
    this.occluderMaterial = buildOccluderMaterial()
    for (const s of this.slots) this.attachOccluder(s)
  }

  private attachOccluder(slot: Slot) {
    if (!this.occluderGeometry || !this.occluderMaterial) return
    slot.occluder.geometry = this.occluderGeometry
    slot.occluder.material = this.occluderMaterial
    slot.occluder.visible = true
  }

  /** Tamaño del búfer. Debe ser el del video, no el del contenedor. */
  setSize(width: number, height: number) {
    this.viewport.set(width, height)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
  }

  setFit(fit: Partial<FitSettings>) {
    this.fit = { ...this.fit, ...fit }
    for (const s of this.slots) this.applyFit(s)
  }

  getFit(): FitSettings {
    return { ...this.fit }
  }

  /**
   * Reemplaza el modelo. Acepta una ruta .glb/.gltf. `onProgress` recibe la
   * fracción descargada (0..1) o null si el servidor no informa el tamaño.
   * Los modelos ya cargados se sirven de una caché por URL: cambiar de color
   * y volver es instantáneo.
   */
  async loadModel(url: string, onProgress?: ModelProgress, marco: MarcoFicha | null = null): Promise<void> {
    const seq = ++this.loadSeq
    const object = await loadGlassesModel(url, onProgress)
    if (seq !== this.loadSeq) return
    if (!marco) { this.setPrototype(object, false); return }
    // Copia propia con el marco del color de la ficha si la textura no calza
    // (la caché conserva el original).
    const copia = object.clone(true)
    ajustarMarco(copia, marco)
    this.setPrototype(copia, false)
  }

  /** Modelo provisional mientras no haya .glb: aros y patillas simples. */
  usePlaceholder() {
    ++this.loadSeq
    this.setPrototype(buildPlaceholder(), true)
  }

  private setPrototype(object: THREE.Object3D, owned: boolean) {
    if (this.prototype && this.prototypeOwned) disposeTree(this.prototype)
    if (owned) normalizeToUnitWidth(object)
    this.prototype = object
    this.prototypeOwned = owned
    for (const s of this.slots) this.dressSlot(s)
  }

  private dressSlot(slot: Slot) {
    slot.holder.clear()
    if (this.prototype) slot.holder.add(this.prototype.clone(true))
    this.applyFit(slot)
  }

  /** Con una distancia pupilar real cargada, manda esa medida y no el ajuste automático. */
  setAutoAncho(on: boolean) {
    this.autoAncho = on
    for (const s of this.slots) this.applyFit(s)
  }

  private applyFit(slot: Slot) {
    const holder = slot.holder
    holder.scale.setScalar(this.fit.width * (this.autoAncho ? (slot.ancho ?? 1) : 1))
    holder.position.set(
      CANON_EYE_CENTER.x,
      CANON_EYE_CENTER.y + this.fit.offsetY,
      CANON_EYE_CENTER.z + this.fit.offsetZ,
    )
    holder.rotation.set(THREE.MathUtils.degToRad(this.fit.tiltDeg), 0, 0)
  }

  private ensureSlots(n: number) {
    while (this.slots.length < n) {
      const head = new THREE.Group()
      head.matrixAutoUpdate = false
      head.visible = false
      const holder = new THREE.Group()
      head.add(holder)
      // Se dibuja antes que los lentes y sólo en profundidad: tapa las patillas
      // que pasan por detrás de la cara sin pintar nada encima del video.
      const occluder = new THREE.Mesh()
      occluder.renderOrder = -1
      occluder.visible = false
      head.add(occluder)
      head.add(buildSkullOccluder())
      this.scene.add(head)
      const slot: Slot = {
        head,
        holder,
        occluder,
        smoother: new MatrixSmoother(),
        eyeFilters: [new OneEuro(), new OneEuro(), new OneEuro(), new OneEuro()],
        anchor: null,
        ancho: null,
      }
      this.slots.push(slot)
      this.dressSlot(slot)
      this.attachOccluder(slot)
    }
  }

  /**
   * Coloca un par de lentes por cara, con la pose que entrega MediaPipe.
   *
   * MediaPipe no garantiza que las caras mantengan el mismo índice entre
   * cuadros: con dos o más personas, emparejarlas por índice (el orden crudo
   * del detector) hace que los filtros de un slot alternen entre personas y
   * los lentes salten de una cara a otra. Así que cada slot queda anclado a la
   * persona cuyo centro de ojos le quedó más cerca en el cuadro anterior; las
   * caras nuevas — o las que quedan sin dueño — se reparten en slots libres.
   */
  updateFaces(faces: FacePose[]) {
    this.ensureSlots(faces.length)
    const now = performance.now()
    const centers = faces.map(faceCenter)

    // 1) Reasignar a los slots que ya siguen a alguien: emparejar todas las
    //    parejas (slot, cara) con su distancia y tomarlas de menor a mayor.
    //    Así cada persona se queda con su propio filtro aunque MediaPipe
    //    reordene las caras entre cuadros o dos personas crucen posiciones.
    const claim = new Map<number, number>()
    const taken = new Set<number>()
    const pairs: { s: number; f: number; d: number }[] = []
    for (let s = 0; s < this.slots.length; s++) {
      const anchor = this.slots[s].anchor
      if (!anchor) continue
      for (let f = 0; f < faces.length; f++) {
        const c = centers[f]
        if (!c) continue
        const d = c.distanceTo(anchor)
        if (d < MAX_TRACK_DIST) pairs.push({ s, f, d })
      }
    }
    pairs.sort((a, b) => a.d - b.d)
    for (const p of pairs) {
      if (claim.has(p.s) || taken.has(p.f)) continue
      claim.set(p.s, p.f)
      taken.add(p.f)
    }

    // 2) Lo que queda — cara recién detectada o que perdió a su slot — a cualquier
    //    slot aún sin dueño en este cuadro. Si ese slot seguía a otra persona,
    //    se limpian sus filtros: sin esto los lentes se deslizarían desde la
    //    cara anterior en vez de aparecer sobre la nueva.
    let free = 0
    for (let f = 0; f < faces.length; f++) {
      if (taken.has(f)) continue
      while (free < this.slots.length && claim.has(free)) free++
      if (free >= this.slots.length) break
      const slot = this.slots[free]
      if (slot.anchor) {
        slot.smoother.reset()
        slot.eyeFilters.forEach((e) => e.reset())
        slot.anchor = null
        slot.ancho = null
      }
      claim.set(free, f)
      taken.add(f)
      free++
    }

    this.slots.forEach((slot, i) => {
      const fi = claim.get(i)
      const face = fi === undefined ? undefined : faces[fi]
      if (!face) {
        // Sin cara que seguir: se desengancha. Los filtros se limpian aquí para
        // que al volver no arrastren la pose de otra persona.
        slot.anchor = null
        slot.head.visible = false
        slot.smoother.reset()
        slot.eyeFilters.forEach((f) => f.reset())
        slot.ancho = null
        return
      }
      slot.anchor = centers[fi!] ?? slot.anchor
      slot.head.visible = true
      slot.head.matrix.fromArray(slot.smoother.smooth([...face.matrix], now))
      // Con matrixAutoUpdate apagado, three no recalcula matrixWorld salvo que
      // se le avise: sin esto el grupo se queda en la identidad y no se ve nada.
      slot.head.matrixWorldNeedsUpdate = true
      if (face.eyes) {
        const [fx1, fy1, fx2, fy2] = slot.eyeFilters
        this.alignHead(slot, {
          right: { x: fx1.filter(face.eyes.right.x, now), y: fy1.filter(face.eyes.right.y, now) },
          left: { x: fx2.filter(face.eyes.left.x, now), y: fy2.filter(face.eyes.left.y, now) },
        })
        if (face.temples) this.medirAncho(slot, face.temples)
      }
    })
  }

  /**
   * La pose de MediaPipe supone una cámara de 63° de campo visual y las webcams
   * reales no lo cumplen: de ahí salían lentes enormes, torcidos y corridos.
   * De la matriz se conserva el giro en profundidad, que es lo que da el efecto
   * 3D, y el resto se mide sobre los ojos, que sí son exactos en píxeles. La
   * corrección se aplica a la cabeza entera para que el oclusor calce con ella.
   */
  private alignHead(slot: Slot, eyes: { right: Point2; left: Point2 }) {
    const canon = this.canonical
    if (!canon) return
    const { x: vw, y: vh } = this.viewport
    const rightPx = { x: eyes.right.x * vw, y: eyes.right.y * vh }
    const leftPx = { x: eyes.left.x * vw, y: eyes.left.y * vh }
    const spanPx = Math.hypot(leftPx.x - rightPx.x, leftPx.y - rightPx.y)
    if (!spanPx) return

    const eyeToPx = (v: THREE.Vector3) => this.toPixels(this.tmp.copy(v).applyMatrix4(slot.head.matrix))

    // 1) Escala: sólo la parte 3x3, para no mover la cabeza de sitio.
    const a = eyeToPx(canon.eyeRight)
    const b = eyeToPx(canon.eyeLeft)
    const havePx = Math.hypot(b.x - a.x, b.y - a.y)
    if (havePx > 0.01) {
      const k = spanPx / havePx
      const e = slot.head.matrix.elements
      for (let i = 0; i < 11; i++) if (i % 4 !== 3) e[i] *= k
    }

    // 2) Inclinación: alinear la línea de ojos de la malla con la medida.
    const a2 = eyeToPx(canon.eyeRight)
    const b2 = eyeToPx(canon.eyeLeft)
    // Y crece hacia abajo en píxeles: se niega para razonar en ángulos normales.
    const wantAngle = Math.atan2(-(leftPx.y - rightPx.y), leftPx.x - rightPx.x)
    const haveAngle = Math.atan2(-(b2.y - a2.y), b2.x - a2.x)
    const roll = wantAngle - haveAngle
    if (Number.isFinite(roll) && Math.abs(roll) > 1e-4) {
      // Matrices reutilizadas: esto corre por cara y por cuadro.
      const pivot = this.tmp2.set(0, 0, 0).applyMatrix4(slot.head.matrix)
      this.mA.makeTranslation(pivot.x, pivot.y, pivot.z)
      this.mB.makeRotationZ(roll)
      this.mA.multiply(this.mB)
      this.mB.makeTranslation(-pivot.x, -pivot.y, -pivot.z)
      this.mA.multiply(this.mB)
      slot.head.matrix.premultiply(this.mA)
    }

    // 3) Posición: clavar el punto medio de los ojos sobre el medido.
    const a3 = eyeToPx(canon.eyeRight)
    const b3 = eyeToPx(canon.eyeLeft)
    const now = { x: (a3.x + b3.x) / 2, y: (a3.y + b3.y) / 2 }
    const want = { x: (rightPx.x + leftPx.x) / 2, y: (rightPx.y + leftPx.y) / 2 }
    const depth = Math.abs(slot.head.matrix.elements[14])
    if (depth) {
      const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)
      const perPx = (2 * tanHalf * depth) / vh
      slot.head.matrix.elements[12] += (want.x - now.x) * perPx
      slot.head.matrix.elements[13] -= (want.y - now.y) * perPx
    }
    slot.head.matrixWorldNeedsUpdate = true
    slot.head.updateMatrixWorld(true)

  }

  /**
   * Compara el ancho sien a sien medido con el de la cara estándar puesta en
   * la misma pose (ya escalada a los ojos de la persona). La proporción entre
   * los dos es cuánto más ancha o angosta es esta cabeza.
   */
  private medirAncho(slot: Slot, temples: { right: Point2; left: Point2 }) {
    const canon = this.canonical
    if (!canon) return
    // Giro a los lados: cuánto se inclina hacia X el eje Z de la cabeza (el que
    // apunta al frente), sin importar si la malla lo trae hacia +Z o -Z.
    const e = slot.head.matrix.elements
    const largo = Math.hypot(e[8], e[9], e[10])
    if (!largo || Math.abs(e[8]) / largo > Math.sin(ANCHO_GIRO_MAX)) return
    const { x: vw, y: vh } = this.viewport
    const medido = Math.hypot((temples.left.x - temples.right.x) * vw, (temples.left.y - temples.right.y) * vh)
    const a = this.toPixels(this.tmp.copy(canon.templeRight).applyMatrix4(slot.head.matrix))
    const b = this.toPixels(this.tmp.copy(canon.templeLeft).applyMatrix4(slot.head.matrix))
    const estandar = Math.hypot(b.x - a.x, b.y - a.y)
    if (!medido || estandar < 1) return
    const r = Math.min(ANCHO_MAX, Math.max(ANCHO_MIN, medido / estandar))
    slot.ancho = slot.ancho === null ? r : slot.ancho + (r - slot.ancho) * ANCHO_SUAVE
    if (this.autoAncho) slot.holder.scale.setScalar(this.fit.width * slot.ancho)
  }

  /** Proyecta un punto del mundo a píxeles del video. */
  private toPixels(world: THREE.Vector3): Point2 {
    const v = this.tmp3.copy(world).project(this.camera)
    return { x: (v.x * 0.5 + 0.5) * this.viewport.x, y: (-v.y * 0.5 + 0.5) * this.viewport.y }
  }

  /**
   * Luz que sigue a la del ambiente real: cada ~700 ms se muestrea el cuadro
   * de la cámara a 16x16 y se ajustan exposición del entorno, luz principal y
   * color de la luz de relleno. Así un lente en una pieza cálida y oscura no
   * sale iluminado como en un estudio blanco, que es lo que delata el montaje.
   */
  adaptLighting(video: HTMLVideoElement, ts: number) {
    if (!this.probe) {
      const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(16, 16) : Object.assign(document.createElement('canvas'), { width: 16, height: 16 })
      this.probe = { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null, last: 0 }
    }
    const p = this.probe
    if (!p.ctx || ts - p.last < 700 || video.readyState < 2) return
    p.last = ts
    p.ctx.drawImage(video, 0, 0, 16, 16)
    const d = p.ctx.getImageData(0, 0, 16, 16).data
    let r = 0, g = 0, b = 0
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2] }
    const n = d.length / 4
    r /= n * 255; g /= n * 255; b /= n * 255
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    // Exposición: pieza oscura → menos entorno; pieza muy clara → más, con tope.
    const target = THREE.MathUtils.clamp(0.55 + (lum - 0.45) * 1.2, 0.45, 1.25)
    this.envScale += (target - this.envScale) * 0.35
    this.scene.environmentIntensity = this.envBase * this.envScale
    this.key.intensity = 0.7 + this.envScale * 0.5
    // Tinte del ambiente (luz cálida de una lámpara, azul de una ventana) en la
    // luz de relleno, suavizado hacia el blanco para no teñir de más.
    const m = Math.max(r, g, b) || 1
    this.hemi.color.setRGB(0.6 + 0.4 * (r / m), 0.6 + 0.4 * (g / m), 0.6 + 0.4 * (b / m))
  }

  render() {
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.disposed = true
    if (this.prototype && this.prototypeOwned) disposeTree(this.prototype)
    this.prototype = null
    for (const s of this.slots) {
      s.holder.clear()
      this.scene.remove(s.head)
    }
    this.slots = []
    this.occluderGeometry?.dispose()
    this.occluderMaterial?.dispose()
    this.environment?.dispose()
    this.scene.environment = null
    this.renderer.dispose()
  }
}

export type ModelProgress = (fraction: number | null) => void

/**
 * Caché de modelos por URL. Un .glb pesa uno o dos MB y ajustarle materiales y
 * normales tarda: se hace una sola vez y cada escena usa clones que comparten
 * geometría y materiales. Por eso la escena no destruye estos prototipos.
 */
const modelCache = new Map<string, Promise<THREE.Object3D>>()

/**
 * Descargas de .glb en curso. Separadas del parseo para poder empezar a bajar
 * el modelo apenas se entra al probador, en paralelo con la cámara y el
 * detector de caras; antes recién partía con la cámara ya encendida. Quien
 * llegue después se cuelga de la misma descarga y recibe su avance.
 */
type Download = { promise: Promise<ArrayBuffer>; listeners: Set<ModelProgress>; last: number | null }
const downloads = new Map<string, Download>()

function downloadGlb(url: string, onProgress?: ModelProgress): Promise<ArrayBuffer> {
  let d = downloads.get(url)
  if (!d) {
    const listeners = new Set<ModelProgress>()
    const dl: Download = { listeners, last: null, promise: Promise.resolve(new ArrayBuffer(0)) }
    dl.promise = new THREE.FileLoader()
      .setResponseType('arraybuffer')
      .loadAsync(url, (ev) => {
        dl.last = ev.lengthComputable && ev.total > 0 ? Math.min(1, ev.loaded / ev.total) : null
        for (const l of listeners) l(dl.last)
      }) as Promise<ArrayBuffer>
    // Un fallo de red no debe quedar guardado: así se puede reintentar.
    dl.promise.catch(() => downloads.delete(url))
    downloads.set(url, dl)
    d = dl
  }
  if (!onProgress) return d.promise
  const dl = d
  dl.listeners.add(onProgress)
  onProgress(dl.last)
  return dl.promise.finally(() => dl.listeners.delete(onProgress))
}

/** Empieza a bajar el .glb (no hace nada si ya está bajando o listo). La promesa avisa cuándo terminó; nunca falla. */
export function prefetchGlassesModel(url: string): Promise<void> {
  if (modelCache.has(url)) return Promise.resolve()
  return downloadGlb(url).then(() => undefined, () => undefined)
}

function loadGlassesModel(url: string, onProgress?: ModelProgress): Promise<THREE.Object3D> {
  const cached = modelCache.get(url)
  if (cached) {
    onProgress?.(1)
    return cached
  }
  // Avisa de inmediato que empezó (tamaño aún desconocido) para que el
  // indicador aparezca antes del primer trozo descargado.
  onProgress?.(null)
  const p = downloadGlb(url, onProgress)
    .then((buffer) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, THREE.LoaderUtils.extractUrlBase(url)))
    .then((gltf) => {
      // Ya parseado: el búfer crudo no hace falta en memoria.
      downloads.delete(url)
      tuneGlassesMaterials(gltf.scene)
      normalizeToUnitWidth(gltf.scene)
      onProgress?.(1)
      return gltf.scene
    })
  // Un fallo de red no debe quedar cacheado: así se puede reintentar.
  p.catch(() => modelCache.delete(url))
  modelCache.set(url, p)
  return p
}

/**
 * Ajustes de material. El modelo manda: se respetan sus texturas de color,
 * relieve y rugosidad, que es lo que lo hace parecerse al producto real. Sólo
 * se corrigen las tres cosas que un .glb sacado de una foto suele traer mal.
 */
/** Entorno claro que reflejan las lentes espejadas; lo fija GlassesScene al crearse. */
let mirrorEnvironment: THREE.Texture | null = null

function tuneGlassesMaterials(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const esLente = mats.some((m) => m.name === 'lente-cristal')
    mesh.material = mats.map((m) => {
      const src = m as THREE.MeshPhysicalMaterial
      // Cristal: solo si el modelo ya lo trae traslúcido (alphaMode BLEND,
      // opacidad < 1 o transmisión). Los .glb generados con IA suelen traer
      // las lentes opacas y así se dejan: inventarles transparencia mostraría
      // la cara detrás de un cristal que el producto real no tiene.
      const transmission = src.transmission ?? 0
      const seeThrough = !!src.transparent || (src.opacity ?? 1) < 1 || transmission > 0
      // Lente de cristal marcada por nuestro pipeline (glb-lentes-cristal): vidrio
      // tintado, sin laca ni reflejo duro del entorno (con ellos sale lechosa sobre
      // la cara real). Solo la cara frontal y sin escribir profundidad, para que
      // el marco y la piel se vean detrás.
      if (src.name === 'lente-cristal') {
        // Espejado (metalness alto en el .glb): refleja el entorno con fuerza;
        // ahumado: casi nada, para no salir lechoso sobre la cara real.
        const espejo = (src.metalness ?? 0) > 0.5
        return new THREE.MeshPhysicalMaterial({
          // El nombre marca la lente para ajustarMarco (no repintarla).
          name: 'lente-cristal',
          color: src.color ?? new THREE.Color(0x224433),
          transparent: true,
          opacity: src.opacity ?? 0.8,
          roughness: espejo ? 0.05 : 0.18,
          metalness: espejo ? 1 : 0,
          envMap: espejo ? mirrorEnvironment : null,
          envMapIntensity: espejo ? 1 : 0.45,
          // Tornasol leve del recubrimiento espejado; sin laca en el ahumado
          // (sobre la cara real la laca lo deja lechoso).
          clearcoat: espejo ? 1 : 0,
          clearcoatRoughness: 0.03,
          iridescence: espejo ? 0.35 : 0,
          iridescenceIOR: 1.6,
          iridescenceThicknessRange: [180, 420],
          dithering: true,
          depthWrite: false,
          side: THREE.FrontSide,
        })
      }
      const tuned = new THREE.MeshPhysicalMaterial({
        map: src.map ?? null,
        // Sin mapa de normales: el del escaneo llena el acetato de arrugas que
        // de cerca parecen papel estrujado. La forma buena ya está en la malla.
        roughnessMap: src.roughnessMap ?? null,
        metalnessMap: src.metalnessMap ?? null,
        alphaMap: src.alphaMap ?? null,
        alphaTest: src.alphaTest ?? 0,
        color: src.color ?? new THREE.Color(0xffffff),
        roughness: src.roughnessMap ? 1 : 0.35,
        metalness: src.metalnessMap ? 1 : 0.1,
        envMapIntensity: 0.75,
        transparent: seeThrough,
        opacity: seeThrough ? src.opacity : 1,
        transmission,
        thickness: transmission > 0 ? (src.thickness ?? 0.4) : 0,
        ior: src.ior ?? 1.5,
        // Laca: el brillo del acetato pulido. Contenida a propósito: subirla
        // hace que cada imperfección del escaneo devuelva un destello duro.
        clearcoat: 0.35,
        clearcoatRoughness: 0.22,
        // Sólo la cara frontal: con las dos, las caras traseras del escaneo
        // asoman por el borde y dibujan un contorno dentado.
        side: THREE.FrontSide,
      })
      src.dispose()
      return tuned
    })[0] as THREE.Material

    // Normales suavizadas: el escaneo trae caras planas y a esta escala se ven
    // las facetas del borde de la montura.
    // La lente lleva normales de cristal curvo (prepararLente): sin facetas en el reflejo.
    if (esLente) { prepararLente(mesh.geometry); return }
    mesh.geometry.deleteAttribute('normal')
    mesh.geometry.computeVertexNormals()
  })
}

/**
 * Centra el modelo y lo deja con un ancho de 1.
 *
 * La referencia es el frente de la montura, no la caja completa: las patillas
 * son largas y casi nunca simétricas, así que centrar por la caja entera corría
 * los lentes hacia un lado de la cara. El origen queda en el centro del frente,
 * con las patillas hacia -Z, que es como se cuelga de la cabeza.
 */
function normalizeToUnitWidth(model: THREE.Object3D) {
  model.position.set(0, 0, 0)
  model.scale.set(1, 1, 1)
  model.rotation.set(0, 0, 0)
  model.updateMatrixWorld(true)

  const all = new THREE.Box3().setFromObject(model)
  const depth = all.max.z - all.min.z
  // El frente: el tercio delantero, donde están los cristales y el puente.
  const zFront = all.max.z - depth * 0.34

  const front = new THREE.Box3()
  const v = new THREE.Vector3()
  model.traverse((o) => {
    const mesh = o as THREE.Mesh
    const pos = mesh.geometry?.attributes?.position
    if (!mesh.isMesh || !pos) return
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(mesh.matrixWorld)
      if (v.z >= zFront) front.expandByPoint(v)
    }
  })

  const box = front.isEmpty() ? all : front
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)
  if (size.x <= 0) return

  const k = 1 / size.x
  model.scale.setScalar(k)
  // Origen en el centro del frente. En Z se usa el plano medio de los cristales
  // y no su cara externa: cuanto más adelantado el origen, más se corren los
  // lentes hacia un lado al girar la cabeza.
  model.position.set(-center.x * k, -center.y * k, -center.z * k)
}

function buildPlaceholder(): THREE.Object3D {
  const g = new THREE.Group()
  const frame = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.35, metalness: 0.2 })
  const lens = new THREE.MeshPhysicalMaterial({
    color: 0x14141c,
    roughness: 0.08,
    metalness: 0,
    transmission: 0.55,
    thickness: 0.4,
    transparent: true,
    opacity: 0.82,
  })

  for (const side of [-1, 1]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.035, 12, 40), frame)
    rim.position.set(side * 0.3, 0, 0)
    g.add(rim)

    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.26, 40), lens)
    glass.position.set(side * 0.3, 0, 0.002)
    g.add(glass)

    const temple = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.035, 0.035), frame)
    temple.position.set(side * 0.56, 0.06, -0.3)
    temple.rotation.y = side * -0.35
    g.add(temple)
  }

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, 0.03), frame)
  g.add(bridge)
  return g
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.geometry) mesh.geometry.dispose()
    const mat = mesh.material
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
    else mat?.dispose()
  })
}
