'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { formatCLP } from '@/lib/format'
import type { Box, FacePose } from '../face-tracker'
import { openCamera, stopStream } from '../camera'
import { errorDeCamara, navegadorInterno, plataforma, SIN_RESPUESTA, type ErrorDeCamara } from '../camara-error'
import { prefetchCriticos } from '../assets'
import type { BackgroundBlur } from '../background-blur'
import type { GlassesScene } from '../glasses-scene'
import { DEFAULT_FIT, type FitSettings } from '../fit'
import { drawStamp, readStampFonts, type Stamp } from '../stamp'
import type { MarcoFicha } from '../lens'

type Status = 'idle' | 'loading' | 'running' | 'error'

/** Cuánto se espera a que el navegador entregue la cámara (incluye el aviso de permiso). */
const CAMARA_TIEMPO_MAX = 30_000

const sinSuscripcion = () => () => {}

export type LiveModel = { id: string; name: string; url: string | null; stamp?: Stamp; marco?: MarcoFicha | null }

/**
 * Distancia pupilar de referencia, en milímetros: con ella el calce por
 * defecto (DEFAULT_FIT.width) da unos lentes de ancho normal de adulto. La
 * medida que entra el usuario reescala contra esta.
 */
const PD_REF = 63
const PD_MIN = 50
const PD_MAX = 76
const PD_KEY = 'allister:pd'

/** Foto tomada en el probador, ya con el rótulo del lente encima. */
type Shot = { url: string; blob: Blob }

/**
 * three.js y MediaPipe llegan en un import aparte: la página se muestra al
 * instante y el motor baja por detrás (ver engine.ts).
 */
type Engine = typeof import('../engine')
let enginePromise: Promise<Engine> | null = null
function loadEngine(): Promise<Engine> {
  enginePromise ??= import('../engine').catch((e) => {
    enginePromise = null
    throw e
  })
  return enginePromise
}

export function LiveTryOn({ models, calibrable = false }: { models: LiveModel[]; calibrable?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<GlassesScene | null>(null)
  const engineRef = useRef<Engine | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number>(0)
  const lastTsRef = useRef(-1)
  // El bucle corre a 30-60 fps: sin este espejo, cada cuadro provocaría un
  // re-render de React aunque el estado no haya cambiado.
  const faceCountRef = useRef(0)
  // Privacidad: encuadre a la cara y fondo borroso. El video real nunca se
  // muestra: cada cuadro se compone en `frameRef` (persona nítida, fondo
  // difuminado) y sobre ese lienzo van los lentes. El wrapper se escala para
  // acercar la cara. La foto guardada sale de esos mismos lienzos, así nunca
  // sale el fondo nítido.
  const zoomRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLCanvasElement>(null)
  const blurRef = useRef<BackgroundBlur | null>(null)
  const focusRef = useRef<Box | null>(null)
  const blurOnRef = useRef(false)

  /** Rótulo en pantalla: de ahí se copian las tipografías al marcar la foto. */
  const captionRef = useRef<HTMLDivElement>(null)
  /** Todo el probador (marco y botones): se acerca a la vista en el teléfono. */
  const rootRef = useRef<HTMLDivElement>(null)
  /** Panel de la distancia pupilar: se abre debajo y hay que ir a verlo. */

  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState<ErrorDeCamara | null>(null)
  // Navegador interno de Instagram/Facebook/TikTok: solo existe en el cliente.
  const app = useSyncExternalStore(sinSuscripcion, () => navegadorInterno(navigator.userAgent), () => null)
  const [faceCount, setFaceCount] = useState(0)
  // Siempre la cámara frontal: el probador es para verse a uno mismo.
  const [facing] = useState<'user' | 'environment'>('user')
  const [modelId, setModelId] = useState(models[0]?.id ?? '')
  const [fit, setFit] = useState<FitSettings>(DEFAULT_FIT)
  const [showFit, setShowFit] = useState(false)
  // Apagado por defecto (pedido del negocio): el botón lo enciende.
  const [blurOn] = useState(false)
  /** Si el segmentador no cargó, el botón de fondo borroso no tiene sentido. */
  const [blurAvailable, setBlurAvailable] = useState(true)
  /** Progreso de descarga del .glb (0..1), null si es indeterminado, undefined si no hay carga. */
  const [modelProgress, setModelProgress] = useState<number | null | undefined>(undefined)
  /**
   * Distancia pupilar en mm. Null es "automático": los lentes se escalan con
   * la cara. Con una medida real quedan del tamaño que tienen de verdad, que
   * es lo que cambia entre una cara chica y una grande.
   */
  const [pd] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null
    const saved = Number(localStorage.getItem(PD_KEY))
    return saved >= PD_MIN && saved <= PD_MAX ? saved : null
  })
  /** Última foto tomada: se revisa antes de descargarla o compartirla. */
  const [shot, setShot] = useState<Shot | null>(null)
  /** Compartir con archivo: existe en el teléfono, casi nunca en el escritorio. */
  const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'

  const stamp = (models.find((m) => m.id === modelId) ?? models[0])?.stamp ?? null

  useEffect(() => {
    blurOnRef.current = blurOn
    if (!blurOn) {
      focusRef.current = null
      const z = zoomRef.current
      if (z) z.style.transform = ''
    }
  }, [blurOn])

  /**
   * El cuadro compuesto imita el recorte object-cover del video y el lienzo
   * de los lentes debe ocupar exactamente el mismo recuadro: si se estiran al
   * contenedor, quedan desalineados y los lentes aparecen corridos.
   */
  const syncCanvasToVideo = useCallback(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    const stage = stageRef.current
    if (!video || !canvas || !stage || !video.videoWidth) return
    const cw = stage.clientWidth
    const ch = stage.clientHeight
    const scale = Math.max(cw / video.videoWidth, ch / video.videoHeight)
    const w = video.videoWidth * scale
    const h = video.videoHeight * scale
    for (const c of [canvas, frameRef.current]) {
      if (!c) continue
      c.style.width = `${w}px`
      c.style.height = `${h}px`
      c.style.left = `${(cw - w) / 2}px`
      c.style.top = `${(ch - h) / 2}px`
    }
  }, [])

  /**
   * Acerca la cara: escala y desplaza el wrapper (cuadro + lentes) para que la
   * caja de enfoque llene el escenario. Se suaviza cuadro a cuadro para que no
   * tiemble.
   */
  const applyZoom = useCallback((faces: FacePose[]) => {
    const z = zoomRef.current
    const stage = stageRef.current
    const video = videoRef.current
    const engine = engineRef.current
    if (!z || !stage || !video || !video.videoWidth || !engine) return
    const cw = stage.clientWidth
    const ch = stage.clientHeight
    const target = engine.focusBox(faces, cw / ch, video.videoWidth, video.videoHeight)
    if (target) {
      const prev = focusRef.current
      const a = prev ? 0.1 : 1
      focusRef.current = prev
        ? { x: prev.x + (target.x - prev.x) * a, y: prev.y + (target.y - prev.y) * a, w: prev.w + (target.w - prev.w) * a, h: prev.h + (target.h - prev.h) * a }
        : target
    }
    const box = focusRef.current
    if (!box) return
    // Rectángulo del video ya recortado por object-cover, en px del escenario.
    const cover = Math.max(cw / video.videoWidth, ch / video.videoHeight)
    const vw = video.videoWidth * cover
    const vh = video.videoHeight * cover
    const vx = (cw - vw) / 2
    const vy = (ch - vh) / 2
    const bx = vx + box.x * vw
    const by = vy + box.y * vh
    const bw = box.w * vw
    const bh = box.h * vh
    const k = Math.min(2.4, Math.max(1, Math.min(cw / bw, ch / bh)))
    const tx = cw / 2 - k * (bx + bw / 2)
    const ty = ch / 2 - k * (by + bh / 2)
    z.style.transformOrigin = '0 0'
    z.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${k.toFixed(3)})`
  }, [])

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    stopStream(streamRef.current)
    streamRef.current = null
    const v = videoRef.current
    if (v) v.srcObject = null
    setStatus('idle')
    setFaceCount(0)
    setModelProgress(undefined)
    faceCountRef.current = 0
    focusRef.current = null
    if (zoomRef.current) zoomRef.current.style.transform = ''
  }, [])

  const start = useCallback(async () => {
    const video = videoRef.current
    const canvas = canvasRef.current
    const frame = frameRef.current
    if (!video || !canvas || !frame) return

    setStatus('loading')
    setError(null)
    // La cámara pide permiso mientras baja el motor: el diálogo sale ya.
    const camera = openCamera(facing)
    camera.catch(() => undefined)
    // Algunos navegadores internos de apps nunca contestan al pedir la cámara:
    // sin un tope, el cliente se queda mirando "Encendiendo…" para siempre.
    const cameraATiempo = Promise.race([
      camera,
      new Promise<never>((_, reject) => setTimeout(() => reject(new DOMException('La cámara no respondió.', SIN_RESPUESTA)), CAMARA_TIEMPO_MAX)),
    ])
    try {
      const engine = await loadEngine()
      engineRef.current = engine
      // El .glb baja apenas esté lo que enciende la cámara (WASM y modelo de
      // la cara), mientras la GPU se inicializa: así no le quita red a eso.
      const chosen = models.find((m) => m.id === modelId)
      if (chosen?.url) void prefetchCriticos().then(() => engine.prefetchGlassesModel(chosen.url!))
      // El segmentador (otra instancia del WASM de MediaPipe) solo sirve para
      // el fondo borroso: si está apagado no se carga. Es opcional: si no
      // carga, el probador sigue andando con el fondo a la vista.
      const [landmarker, segmenter, stream] = await Promise.all([
        engine.loadFaceLandmarker(),
        blurOnRef.current ? engine.loadPersonSegmenter().catch(() => null) : Promise.resolve(null),
        cameraATiempo,
      ])
      streamRef.current = stream
      video.srcObject = stream
      await video.play()

      blurRef.current = segmenter ? (blurRef.current ?? new engine.BackgroundBlur(segmenter)) : null
      setBlurAvailable(!blurOnRef.current || !!segmenter)

      const scene = (sceneRef.current ??= new engine.GlassesScene(canvas))
      scene.setSize(video.videoWidth, video.videoHeight)
      scene.setFit(scaledFit(fit, pd))
      scene.setAutoAncho(!pd)
      await scene.loadFaceMesh().catch(() => undefined)
      syncCanvasToVideo()

      // Primer cuadro ya compuesto antes de mostrar nada: así no hay un
      // parpadeo del fondo nítido mientras el modelo termina de bajar.
      blurRef.current?.compose(frame, video, performance.now(), blurOnRef.current)
      setStatus('running')
      // La cámara se enciende desde el centro del marco, que en el teléfono
      // suele quedar cortado por la barra de arriba: se centra la vista.
      showAll(rootRef.current)

      // El modelo lo carga el efecto de abajo en cuanto el estado pasa a
      // "running": así el bucle arranca ya y la descarga se ve en el indicador.
      const loop = () => {
        rafRef.current = requestAnimationFrame(loop)
        const ts = performance.now()
        // detectForVideo exige marcas de tiempo estrictamente crecientes.
        if (video.readyState < 2 || ts <= lastTsRef.current) return
        lastTsRef.current = ts

        const faces = engine.readFaces(landmarker.detectForVideo(video, ts))
        scene.updateFaces(faces)
        scene.adaptLighting(video, ts)
        scene.render()
        const blur = blurOnRef.current && !!blurRef.current
        if (blurRef.current) blurRef.current.compose(frame, video, ts, blur)
        else drawPlain(frame, video)
        if (blur) applyZoom(faces)
        if (faces.length !== faceCountRef.current) {
          faceCountRef.current = faces.length
          setFaceCount(faces.length)
        }
      }
      loop()
    } catch (e) {
      // Primero se apaga todo (stop deja el estado en "idle") y después se
      // muestra el error: al revés, el aviso se borraba y el botón parecía no
      // hacer nada.
      stop()
      const err = e as DOMException
      const fallo = errorDeCamara(err?.name, navigator.userAgent)
      setError(fallo)
      setStatus('error')
      // Si falló otra cosa con la cámara ya abierta (o llegó tarde), que no quede encendida.
      void camera.then(stopStream, () => undefined)
    }
  }, [applyZoom, facing, fit, models, modelId, pd, stop, syncCanvasToVideo])

  // Si la persona ya dio permiso de cámara antes, el probador se enciende solo
  // al entrar: un toque menos. Sin permiso, espera el botón (el navegador
  // pregunta recién ahí, cuando se entiende para qué es).
  const autoArranque = useRef(false)
  useEffect(() => {
    if (autoArranque.current || typeof navigator === 'undefined' || !navigator.permissions) return
    autoArranque.current = true
    navigator.permissions
      .query({ name: 'camera' as PermissionName })
      .then((p) => { if (p.state === 'granted') void start() })
      .catch(() => {})
  }, [start])

  // Quien entra al probador viene a probarse: el motor, el detector y el .glb
  // bajan por detrás apenas la página queda quieta, así al tocar "Encender la
  // cámara" ya está todo. Solo descarga, no instancia nada (memoria del
  // iPhone). Con "ahorro de datos" se espera al botón.
  const glbInicial = models.find((m) => m.id === modelId)?.url ?? null
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData) return
    // Lo crítico parte ya, sin esperar a que baje el código del motor.
    const go = () => {
      void prefetchCriticos()
      void loadEngine().then((e) => e.prefetchTryOnAssets(glbInicial)).catch(() => undefined)
    }
    if ('requestIdleCallback' in window) {
      const id = requestIdleCallback(go, { timeout: 1500 })
      return () => cancelIdleCallback(id)
    }
    const t = setTimeout(go, 300)
    return () => clearTimeout(t)
  }, [glbInicial])

  // Cambiar de modelo sin apagar la cámara. Los .glb ya vistos vienen de caché.
  useEffect(() => {
    const scene = sceneRef.current
    if (!scene || status !== 'running') return
    const chosen = models.find((m) => m.id === modelId)
    if (!chosen?.url) {
      scene.usePlaceholder()
      return
    }
    // Si el modelo cambia otra vez a mitad de descarga, este cierre deja de
    // tocar el estado: la carga nueva trae su propio indicador.
    let alive = true
    scene
      .loadModel(chosen.url, (p) => alive && setModelProgress(p), chosen.marco ?? null)
      .catch(() => scene.usePlaceholder())
      .finally(() => alive && setModelProgress(undefined))
    return () => {
      alive = false
    }
  }, [modelId, models, status])

  useEffect(() => {
    sceneRef.current?.setFit(scaledFit(fit, pd))
    // Con distancia pupilar cargada a mano manda esa medida; si no, el ancho de la cara.
    sceneRef.current?.setAutoAncho(!pd)
  }, [fit, pd])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const ro = new ResizeObserver(() => syncCanvasToVideo())
    ro.observe(stage)
    return () => ro.disconnect()
  }, [syncCanvasToVideo])

  // La foto vive en un blob: sin revocarla queda ocupando memoria del navegador.
  useEffect(() => () => {
    if (shot) URL.revokeObjectURL(shot.url)
  }, [shot])

  useEffect(() => () => {
    stop()
    sceneRef.current?.dispose()
    sceneRef.current = null
  }, [stop])

  /**
   * Toma la foto: el mismo cuadro que se ve (persona nítida, fondo difuminado
   * si está activo) con los lentes encima y el rótulo del modelo —nombre,
   * color y precio— marcado abajo, para guardarla o mandársela a alguien.
   */
  async function capture() {
    const video = videoRef.current
    const canvas = canvasRef.current
    const frame = frameRef.current
    const stage = stageRef.current
    if (!video || !canvas || !frame || !frame.width) return
    // La foto sale con el mismo recorte que se ve en pantalla: el escenario
    // muestra el video en object-cover, así que en el teléfono (3/4) hay que
    // recortar el cuadro 16/9 igual que lo recorta el CSS. Sin esto la foto
    // salía apaisada y con franjas negras.
    const aspect = stage && stage.clientHeight ? stage.clientWidth / stage.clientHeight : frame.width / frame.height
    // Con el fondo borroso activo manda la caja de enfoque, que ya viene
    // calculada con la proporción del escenario.
    const box = blurOnRef.current ? focusRef.current : null
    const cover = coverBox(frame.width, frame.height, aspect)
    const sx = Math.round((box ? box.x * frame.width : cover.x))
    const sy = Math.round((box ? box.y * frame.height : cover.y))
    const sw = Math.round((box ? box.w * frame.width : cover.w))
    const sh = Math.round((box ? box.h * frame.height : cover.h))
    const out = document.createElement('canvas')
    out.width = sw
    out.height = sh
    const ctx = out.getContext('2d')
    if (!ctx) return
    // Se guarda como se ve en pantalla: espejado en modo selfie.
    if (facing === 'user') {
      ctx.translate(out.width, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(frame, sx, sy, sw, sh, 0, 0, sw, sh)
    // El lienzo de los lentes va a la resolución de la pantalla (hasta 2x), no
    // a la del video: hay que llevar el recorte a sus píxeles o en un teléfono
    // se copiaba una esquina y la foto salía sin lentes.
    const kx = canvas.width / frame.width
    const ky = canvas.height / frame.height
    ctx.drawImage(canvas, sx * kx, sy * ky, sw * kx, sh * ky, 0, 0, sw, sh)
    // El rótulo se escribe sin espejo: si no, saldría al revés.
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (stamp) drawStamp(ctx, sw, sh, stamp, readStampFonts(captionRef.current))
    const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/jpeg', 0.92))
    if (!blob) return
    setShot((prev) => {
      if (prev) URL.revokeObjectURL(prev.url)
      return { url: URL.createObjectURL(blob), blob }
    })
  }

  function shotFile(shot: Shot) {
    return new File([shot.blob], `allister-${stamp ? slugish(stamp.name) : 'probador'}.jpg`, { type: 'image/jpeg' })
  }

  function download(shot: Shot) {
    const a = document.createElement('a')
    a.href = shot.url
    a.download = shotFile(shot).name
    // Safari en iPhone ignora `download`: al menos así abre la foto en otra
    // pestaña, desde donde se guarda a la galería con el botón de compartir.
    a.target = '_blank'
    a.rel = 'noopener'
    a.click()
  }

  async function share(shot: Shot) {
    const file = shotFile(shot)
    if (!navigator.canShare?.({ files: [file] })) {
      download(shot)
      return
    }
    try {
      await navigator.share({
        files: [file],
        text: stamp ? `${stamp.name} de Allister Eyewear${stamp.price != null ? ` · ${formatCLP(stamp.price)}` : ''}` : 'Probador Allister Eyewear',
      })
    } catch {
      // Cancelar el menú de compartir no es un error que valga mostrar.
    }
  }

  function discard() {
    setShot((prev) => {
      if (prev) URL.revokeObjectURL(prev.url)
      return null
    })
  }

  const running = status === 'running'
  const blurActive = blurOn && blurAvailable

  return (
    <div ref={rootRef} className="tryon">
      <div className="tryon__frame">
        <div ref={stageRef} className={cx('tryon__stage', facing === 'user' && 'is-mirror')}>
          {/* El wrapper es lo que se escala para acercar la cara; adentro van
              el cuadro compuesto y los lentes, así se mueven juntos. */}
          <div ref={zoomRef} className="tryon__zoom">
            {/* El video queda invisible: solo alimenta al detector y al compositor.
                Se mantiene en el DOM (no display:none) para que siga decodificando. */}
            <video ref={videoRef} playsInline muted aria-hidden className="tryon__video" />
            {/* Posición y tamaño los fija syncCanvasToVideo, para calzar con el recorte del video. */}
            <canvas ref={frameRef} className="tryon__canvas tryon__canvas--frame" />
            <canvas ref={canvasRef} className="tryon__canvas" />
          </div>
        </div>

        {!running ? (
          <div className="tryon__overlay">
            {status === 'loading' ? (
              <p className="tryon__note" role="status">Encendiendo la cámara y cargando el detector…</p>
            ) : status === 'error' ? (
              <div className="tryon__box" role="alert">
                <p className="tryon__error">{error?.mensaje}</p>
                <div className="tryon__row">
                  {error?.abrirFuera ? <AbrirFuera /> : null}
                  <button type="button" className={cx('btn btn--sm', error?.abrirFuera ? 'btn--ghost-light' : 'btn--light')} onClick={() => void start()}>
                    Reintentar
                  </button>
                </div>
              </div>
            ) : (
              <div className="tryon__box">
                <p className="tryon__title">Pruébatelos en vivo</p>
                <p className="tryon__note">Usamos la cámara solo en tu equipo: el video no sale de aquí ni se guarda.</p>
                <button type="button" className="btn btn--light" onClick={() => void start()}>
                  Encender la cámara
                  <span className="btn__icon" aria-hidden="true"><IconCamera /></span>
                </button>
                {app ? (
                  <div className="tryon__inapp">
                    <p>Estás en el navegador de {app}: si la cámara no enciende, abre la página en tu navegador.</p>
                    <AbrirFuera />
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {running ? (
          <span className={cx('tryon__pill tryon__pill--left', faceCount > 0 && 'is-on')}>
            {faceCount === 0 ? 'Buscando cara…' : faceCount === 1 ? 'Cara detectada' : `${faceCount} caras`}
            {blurActive ? ' · Fondo borroso' : ''}
          </span>
        ) : null}

        {/* Rótulo del lente, fuera del escenario para que no salga espejado.
            De aquí se copian las tipografías al marcar la foto. */}
        {running && stamp ? (
          <div ref={captionRef} className="tryon__caption">
            <span data-font="logo" className="tryon__brand">Allister Eyewear</span>
            <p data-font="display" className="tryon__name">{stamp.name}</p>
            <p data-font="body" className="tryon__meta">
              {stamp.color ? `${stamp.color}   ` : ''}
              {stamp.price != null ? <span>{formatCLP(stamp.price)}</span> : null}
            </p>
          </div>
        ) : null}

        {/* Disparador dentro del marco: tomar la foto es lo que se hace aquí. */}
        {running && !shot ? (
          <button type="button" onClick={() => void capture()} aria-label="Tomar foto" title="Tomar foto" className="tryon__shutter">
            <span><IconCamera /></span>
          </button>
        ) : null}

        {running && modelProgress !== undefined ? (
          <div role="status" aria-live="polite" className="tryon__pill tryon__pill--right">
            <span className="tryon__bar">
              <span className={cx(modelProgress === null && 'is-indeterminate')} style={modelProgress === null ? undefined : { width: `${Math.round(modelProgress * 100)}%` }} />
            </span>
            Cargando modelo{modelProgress === null ? '…' : ` ${Math.round(modelProgress * 100)}%`}
          </div>
        ) : null}
      </div>

      {running && (models.length > 1 || calibrable) ? (
        <div className="tryon__row tryon__row--start">
          {models.length > 1 ? (
            <div role="tablist" aria-label="Modelo" className="chips">
              {models.map((m) => (
                <button key={m.id} type="button" role="tab" aria-selected={m.id === modelId} onClick={() => setModelId(m.id)} className={cx('chip', m.id === modelId && 'is-on')}>
                  {m.name}
                </button>
              ))}
            </div>
          ) : null}
          {calibrable ? (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setShowFit((v) => !v)}>
              Calce
            </button>
          ) : null}
        </div>
      ) : null}

      {shot ? <ShotPreview shot={shot} canShare={canShare} onDownload={download} onShare={share} onClose={discard} /> : null}
      {calibrable && showFit ? <FitPanel fit={fit} onChange={setFit} /> : null}
    </div>
  )
}

/** Une clases condicionales (el repo no usa clsx). */
function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ')
}

function IconCamera() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  )
}

/**
 * La foto tomada, a pantalla completa y por encima de todo: así se ve entera
 * en el teléfono, con sus botones lejos de la cabecera y de la radio.
 */
function ShotPreview({
  shot,
  canShare,
  onDownload,
  onShare,
  onClose,
}: {
  shot: Shot
  canShare: boolean
  onDownload: (s: Shot) => void
  onShare: (s: Shot) => Promise<void>
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    // Sin esto la página de atrás se desplaza con el dedo bajo la foto.
    const previo = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previo
    }
  }, [onClose])

  // Va colgada del body: dentro de la página queda atrapada en el apilado de
  // las secciones con animación y la tapan la cabecera y la radio.
  return createPortal(
    <div role="dialog" aria-modal aria-label="Tu foto" className="tryon-shot">
      <div className="tryon-shot__top">
        <button type="button" onClick={onClose} aria-label="Cerrar" className="tryon-shot__close">
          ×
        </button>
      </div>
      <div className="tryon-shot__media">
        {/* Blob local: next/image no puede optimizar lo que nunca salió del equipo. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot.url} alt="Tu foto con los lentes puestos" />
      </div>
      <div className="tryon__row">
        <button type="button" className="btn btn--sm btn--light" onClick={() => onDownload(shot)}>Descargar</button>
        {canShare ? (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => void onShare(shot)}>Compartir</button>
        ) : null}
        <button type="button" className="btn btn--sm btn--ghost-light" onClick={onClose}>Repetir</button>
      </div>
    </div>,
    document.body,
  )
}

/**
 * Acerca el probador a la vista dejándolo bajo la barra del sitio (de ahí el
 * scroll-mt del contenedor). En el teléfono el marco es alto y sin esto queda
 * medio tapado por la cabecera o por debajo del pliegue.
 */
function showAll(el: HTMLElement | null) {
  // 'nearest' con los márgenes de scroll del contenedor: mueve lo justo para
  // que el marco y sus botones queden entre la cabecera y la radio.
  el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

/** Recorte centrado que deja el cuadro con la proporción pedida, como object-cover. */
function coverBox(width: number, height: number, aspect: number) {
  const w = Math.min(width, height * aspect)
  const h = Math.min(height, width / aspect)
  return { x: (width - w) / 2, y: (height - h) / 2, w, h }
}

/** Calce con la distancia pupilar aplicada. Sin medida, el calce va tal cual. */
function scaledFit(fit: FitSettings, pd: number | null): FitSettings {
  return pd ? { ...fit, width: (fit.width * PD_REF) / pd } : fit
}

/** Nombre de archivo: sin tildes ni espacios, que viajan mal al compartir. */
function slugish(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'probador'
  )
}

/** Sin segmentador: el cuadro se copia tal cual para que el resto del flujo no cambie. */
function drawPlain(frame: HTMLCanvasElement, video: HTMLVideoElement) {
  if (!video.videoWidth) return
  if (frame.width !== video.videoWidth || frame.height !== video.videoHeight) {
    frame.width = video.videoWidth
    frame.height = video.videoHeight
  }
  frame.getContext('2d')?.drawImage(video, 0, 0, frame.width, frame.height)
}

const SLIDERS: { key: keyof FitSettings; label: string; min: number; max: number; step: number }[] = [
  { key: 'width', label: 'Ancho', min: 10, max: 20, step: 0.1 },
  { key: 'offsetY', label: 'Alto', min: -3, max: 3, step: 0.1 },
  { key: 'offsetZ', label: 'Separación', min: -1, max: 6, step: 0.1 },
  { key: 'tiltDeg', label: 'Inclinación', min: -25, max: 25, step: 0.5 },
]

/** Sirve para encajar un modelo nuevo sin tocar código: los valores se copian a DEFAULT_FIT. */
function FitPanel({ fit, onChange }: { fit: FitSettings; onChange: (f: FitSettings) => void }) {
  return (
    <div className="tryon-fit">
      {SLIDERS.map((sl) => (
        <label key={sl.key} className="tryon-fit__item">
          <span>
            {sl.label}
            <output>{fit[sl.key].toFixed(1)}</output>
          </span>
          <input
            type="range"
            min={sl.min}
            max={sl.max}
            step={sl.step}
            value={fit[sl.key]}
            onChange={(e) => onChange({ ...fit, [sl.key]: Number(e.target.value) })}
          />
        </label>
      ))}
      <pre>{JSON.stringify(fit)}</pre>
    </div>
  )
}

/**
 * Salida del navegador interno de una app: en Android, un enlace que abre
 * Chrome directo; en iPhone no hay forma confiable, así que se copia el
 * enlace para pegarlo en Safari.
 */
function AbrirFuera() {
  const [copiado, setCopiado] = useState(false)
  const android = useSyncExternalStore(sinSuscripcion, () => plataforma(navigator.userAgent) === 'android', () => false)
  if (android) {
    const { host, pathname, search } = window.location
    return (
      // <a> y no Link: es un enlace a otra app, Next no debe interceptarlo.
      <a href={`intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`} className="btn btn--sm btn--light">
        Abrir en Chrome
      </a>
    )
  }
  return (
    <button
      type="button"
      className="btn btn--sm btn--light"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(window.location.href)
          .then(() => setCopiado(true))
          .catch(() => undefined)
      }}
    >
      {copiado ? 'Enlace copiado: pégalo en Safari' : 'Copiar enlace'}
    </button>
  )
}
