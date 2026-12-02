#!/usr/bin/env node
/**
 * Genera modelos 3D (.glb) de lentes con Meshy (Multi-Image to 3D) a partir de
 * las fotos del producto, los normaliza a la convención del probador en vivo y
 * los publica en Supabase Storage (bucket `modelos3d`) actualizando
 * `products.model_3d_url` (migración 0003).
 *
 * Portado del probador de TOPSOL (nj-glasses). Diferencias con ese repo:
 *  - Las fotos vienen de Shopify (image_url + gallery_images) mezcladas con
 *    fotos de estuche, ambiente y modelos: se descartan por nombre y silueta.
 *  - El color sale de `color_label` y el tipo de cristal de `kind`
 *    (sol = tintado/espejo; óptico y lectura = transparente).
 *
 * Uso:
 *   node scripts/meshy-3d.mjs generar <SKU> [--dry] [--modelo latest] [--geo2k]
 *                                            [--fotos 1,2,3] [--sin-subir] [--local]
 *   node scripts/meshy-3d.mjs lote <SKU1,SKU2,...|faltantes> [mismas opciones]
 *                                            [--saltar-hechos] [--parte i/n] [--tipo sol]
 *   node scripts/meshy-3d.mjs normalizar <SKU>   (reprocesa .context/meshy/<sku>.raw.glb)
 *   node scripts/meshy-3d.mjs subir <SKU> [--local]  (sube .context/meshy/<sku>.glb)
 *   node scripts/meshy-3d.mjs reprocesar <SKU1,...|todos|crudos>  (sin créditos: normaliza el .raw.glb,
 *                                            lente de cristal y sube)
 *   node scripts/meshy-3d.mjs vistas <SKU>       (proyecciones XY/ZY/XZ para revisar orientación)
 *   node scripts/meshy-3d.mjs balance
 *
 * Opciones:
 *   --dry        Muestra fotos elegidas y prompt; no gasta créditos.
 *   --modelo X   ai_model de Meshy (por defecto 'latest').
 *   --geo2k      Agrega geometry_resolution: '2k' (más detalle geométrico).
 *   --fotos a,b  Fuerza las fotos por posición en [image_url, ...gallery_images]
 *                (1 = portada). La primera se toma como frente.
 *   --sin-subir  Genera y normaliza pero no publica.
 *   --local      Publica en public/models/glasses/<sku>.glb y en
 *                src/features/tryon/live/local-models.json, sin tocar Storage
 *                ni la DB (sirve para probar antes de aplicar la migración 0003).
 *   --saltar-hechos  En `lote`, omite los SKU que ya tienen modelo.
 *   --parte i/n  En `lote`, toma solo los SKU con índice ≡ i (mod n): permite lanzar n
 *                procesos en paralelo (Meshy admite varias tareas en cola).
 *   --tipo k     En `lote faltantes`, solo productos de ese kind (sol|optico|lectura).
 *
 * Convención del .glb (ver src/features/tryon/live/models.ts):
 *   frente de los lentes hacia +Z, patillas hacia -Z, Y arriba, centrado en el
 *   origen. La escala da igual: la escena normaliza por el ancho.
 *
 * Credenciales: .env.local (MESHY_API_KEY, DATABASE_URL y, para publicar,
 * NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY). Nunca se imprimen.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { getBounds } from '@gltf-transform/core'
import { dedup, prune, weld, simplify, textureCompress, quantize } from '@gltf-transform/functions'
import { MeshoptSimplifier } from 'meshoptimizer'
import { comprimirSinPerdida, crearIO } from './lib/glb-meshopt.mjs'
import { dbClient } from './db-migrate.mjs'

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// Fuera de /tmp: los crudos (.raw.glb) cuestan créditos y deben sobrevivir a un
// reinicio. .context/ está en .gitignore.
const DIR_TMP = path.join(RAIZ, '.context', 'meshy')
const REGISTRO = path.join(DIR_TMP, 'registro.json')
const MESHY = 'https://api.meshy.ai/openapi/v1'
const BUCKET_MODELOS = 'modelos3d'
const POLL_MS = 10_000
const MAX_FOTOS = 4
const DIR_LOCAL = path.join(RAIZ, 'public', 'models', 'glasses')
const MANIFIESTO_LOCAL = path.join(RAIZ, 'src', 'features', 'tryon', 'live', 'local-models.json')
/** Fotos que no son del lente: estuches, plegado genérico, ejemplos de imán. */
const FOTO_AJENA = /estuche|flat_fold|ejemplo_magn|paño|pano_/i
const MAX_LADO_FOTO = 1600
const LIMITE_MB = 4
// Meshy suele ignorar target_polycount; se decima aquí. En Allister el modelo
// solo se ve en el probador en vivo (los lentes ocupan ~400 px en pantalla):
// medido en L28 a 2x, 40k triángulos y texturas 1024 webp q80 se ven igual que
// 90k/2048/q90 y pesan 0,78 MB en vez de 1,73 MB (con meshopt). TOPSOL usa
// 90k/2048 porque además tiene un visor 3D con zoom.
// Sobrescribible por env: MESHY_TRIS, MESHY_TEX, MESHY_TEXQ.
const TRIANGULOS_OBJETIVO = Number(process.env.MESHY_TRIS) || 40_000
const TEX_LADO = Number(process.env.MESHY_TEX) || 1024
const TEX_CALIDAD = Number(process.env.MESHY_TEXQ) || 80

/** Carga .env.local sin dependencias externas (KEY=VALUE, comillas opcionales). */
function cargarEnv() {
  const archivo = path.join(RAIZ, '.env.local')
  if (!fs.existsSync(archivo)) throw new Error('No existe .env.local en la raíz del repo')
  for (const linea of fs.readFileSync(archivo, 'utf8').split('\n')) {
    const m = linea.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!m) continue
    let v = m[2]
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    if (!(m[1] in process.env)) process.env[m[1]] = v
  }
  for (const k of ['MESHY_API_KEY', 'DATABASE_URL']) {
    if (!process.env[k]) throw new Error(`Falta ${k} en .env.local`)
  }
}

const env = (k) => process.env[k]
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// Base de datos y Storage
// ---------------------------------------------------------------------------

async function conDb(fn) {
  // Mismo cliente que db-migrate: TLS verificado contra la CA de Supabase.
  const cliente = dbClient()
  await cliente.connect()
  try {
    return await fn(cliente)
  } finally {
    await cliente.end()
  }
}

let columnaModelo = null
/** ¿Existe products.model_3d_url? (falso hasta aplicar la migración 0003). */
async function hayColumnaModelo() {
  columnaModelo ??= await conDb(async (db) => (await db.query(
    "select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'model_3d_url'",
  )).rowCount > 0)
  return columnaModelo
}

function manifiestoLocal() {
  try { return JSON.parse(fs.readFileSync(MANIFIESTO_LOCAL, 'utf8')) } catch { return {} }
}

async function leerProducto(sku) {
  const conModelo = await hayColumnaModelo()
  const fila = await conDb(async (db) => {
    const r = await db.query(
      `select sku, slug, name, kind, description, color_label, image_url, gallery_images${conModelo ? ', model_3d_url' : ''} from products where sku = $1`,
      [sku],
    )
    return r.rows[0]
  })
  if (!fila) throw new Error(`No existe el producto con SKU ${sku}`)
  fila.model_3d_url ??= manifiestoLocal()[sku] ?? null
  return fila
}

function cabecerasStorage(extra = {}) {
  const clave = env('SUPABASE_SERVICE_ROLE_KEY')
  return { Authorization: `Bearer ${clave}`, apikey: clave, ...extra }
}

/** Nombre de archivo seguro para el SKU (los SKU admiten puntos y guiones). */
const archivoSku = (sku) => sku.toLowerCase().replace(/[^a-z0-9._-]/g, '-')

/** Copia el .glb a public/models/glasses y lo anota en el manifiesto local. */
function publicarLocal(sku, cuerpo) {
  fs.mkdirSync(DIR_LOCAL, { recursive: true })
  const nombre = `${archivoSku(sku)}.glb`
  fs.writeFileSync(path.join(DIR_LOCAL, nombre), cuerpo)
  const m = manifiestoLocal()
  m[sku] = `/models/glasses/${nombre}`
  const ordenado = Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)))
  fs.writeFileSync(MANIFIESTO_LOCAL, JSON.stringify(ordenado, null, 2) + '\n')
  return m[sku]
}

async function subirGlb(sku, rutaGlb, local = false) {
  // Comprimido sin pérdida y verificado (scripts/lib/glb-meshopt.mjs): pesa ~40 % menos.
  const { buffer: cuerpo, antes, despues } = await comprimirSinPerdida(fs.readFileSync(rutaGlb))
  log(`  meshopt sin pérdida: ${(antes / 1048576).toFixed(2)} → ${(despues / 1048576).toFixed(2)} MB`)
  if (local) return publicarLocal(sku, cuerpo)
  for (const k of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) if (!env(k)) throw new Error(`Falta ${k} en .env.local`)
  if (!(await hayColumnaModelo())) throw new Error('Falta la columna products.model_3d_url: aplica la migración 0003 (npm run db:migrate) o usa --local')
  const objeto = `${archivoSku(sku)}.glb`
  const url = `${env('NEXT_PUBLIC_SUPABASE_URL')}/storage/v1/object/${BUCKET_MODELOS}/${objeto}`
  const res = await fetch(url, {
    method: 'POST',
    // Caché de un año: la URL lleva ?v= y cambia al regenerar. Sin esto Storage
    // sirve `no-cache` y el navegador vuelve a bajar el modelo en cada visita.
    headers: cabecerasStorage({ 'Content-Type': 'model/gltf-binary', 'x-upsert': 'true', 'cache-control': 'max-age=31536000' }),
    body: cuerpo,
  })
  if (!res.ok) throw new Error(`Subida a Storage ${res.status}: ${await res.text()}`)
  // ?v= rompe la caché del navegador al regenerar un modelo con el mismo nombre.
  const publica = `${env('NEXT_PUBLIC_SUPABASE_URL')}/storage/v1/object/public/${BUCKET_MODELOS}/${objeto}?v=${Date.now().toString(36)}`
  await conDb((db) => db.query('update products set model_3d_url = $2, updated_at = now() where sku = $1', [sku, publica]))
  return publica
}

// ---------------------------------------------------------------------------
// Meshy
// ---------------------------------------------------------------------------

function cabecerasMeshy() {
  return { Authorization: `Bearer ${env('MESHY_API_KEY')}`, 'Content-Type': 'application/json' }
}

class ErrorMeshy extends Error {
  constructor(status, cuerpo) {
    super(`Meshy ${status}: ${cuerpo}`)
    this.status = status
  }
}

async function meshyBalance() {
  const res = await fetch(`${MESHY}/balance`, { headers: cabecerasMeshy() })
  if (!res.ok) throw new ErrorMeshy(res.status, await res.text())
  return (await res.json()).balance
}

async function meshyCrearTarea(cuerpo) {
  const res = await fetch(`${MESHY}/multi-image-to-3d`, {
    method: 'POST',
    headers: cabecerasMeshy(),
    body: JSON.stringify(cuerpo),
  })
  const texto = await res.text()
  if (!res.ok) throw new ErrorMeshy(res.status, texto)
  return JSON.parse(texto).result
}

async function meshyEsperar(taskId) {
  let ultimo = -1
  for (;;) {
    const res = await fetch(`${MESHY}/multi-image-to-3d/${taskId}`, { headers: cabecerasMeshy() })
    if (res.status === 429) {
      log('  429 al consultar; espero 30 s')
      await dormir(30_000)
      continue
    }
    if (!res.ok) throw new ErrorMeshy(res.status, await res.text())
    const t = await res.json()
    if (t.progress !== ultimo) {
      log(`  ${t.status} ${t.progress ?? 0}%`)
      ultimo = t.progress
    }
    if (t.status === 'SUCCEEDED') return t
    if (t.status === 'FAILED' || t.status === 'CANCELED' || t.status === 'EXPIRED') {
      throw new Error(`Tarea ${taskId} terminó en ${t.status}: ${t.task_error?.message ?? 'sin detalle'}`)
    }
    await dormir(POLL_MS)
  }
}

async function descargar(url, destino) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Descarga ${res.status} de ${url.split('?')[0]}`)
  const buf = Buffer.from(await res.arrayBuffer())
  fs.writeFileSync(destino, buf)
  return buf
}

// ---------------------------------------------------------------------------
// Elección de fotos
// ---------------------------------------------------------------------------

/**
 * Métricas de silueta de una foto de producto sobre fondo claro.
 * Se reduce a 200 px de ancho, se binariza (gris < 140 = objeto) y se mide la
 * caja envolvente del objeto:
 *  - ratio: ancho/alto de la caja.
 *  - relleno: fracción de píxeles oscuros dentro de la caja.
 *  - bordes: cuántos lados de la imagen toca la caja (primeros planos recortados).
 *  - fondo: fracción de píxeles casi blancos en el marco exterior de la foto
 *    (las fotos de ambiente o con modelo dan poco blanco).
 */
async function medirSilueta(buf) {
  const { data, info } = await sharp(buf).rotate().grayscale().resize(200, null).raw().toBuffer({ resolveWithObject: true })
  const W = info.width
  const H = info.height
  let minx = W, maxx = -1, miny = H, maxy = -1, n = 0, blancos = 0, marco = 0
  const franja = Math.max(2, Math.round(W * 0.06))
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const g = data[y * W + x]
      if (x < franja || x >= W - franja || y < franja || y >= H - franja) {
        marco++
        if (g >= 225) blancos++
      }
      if (g >= 140) continue
      n++
      if (x < minx) minx = x
      if (x > maxx) maxx = x
      if (y < miny) miny = y
      if (y > maxy) maxy = y
    }
  }
  const fondo = marco ? blancos / marco : 0
  if (n === 0) return { ratio: 0, relleno: 0, bordes: 0, fondo }
  const bw = maxx - minx + 1
  const bh = maxy - miny + 1
  const bordes = (minx <= 1) + (maxx >= W - 2) + (miny <= 1) + (maxy >= H - 2)
  return { ratio: bw / bh, relleno: n / (bw * bh), bordes, fondo }
}

/**
 * Clasifica la vista según la silueta (fondo claro, lentes centrados):
 *  - 'escena': el marco de la foto no es blanco → foto con modelo o ambiente.
 *  - 'patilla': caja casi cuadrada (ratio < 1,8) o que toca ≥ 2 bordes → primer
 *    plano o encuadre raro, se descarta.
 *  - 'frente': relleno ≥ 0,5 (los dos cristales llenan la caja).
 *  - 'perfil': relleno < 0,2 (una línea fina: patilla + canto del frente).
 *  - 'tres-cuartos': el resto (0,2–0,5).
 */
function clasificarVista(m) {
  if (m.fondo < 0.85) return 'escena'
  if (m.ratio < 1.8 || m.bordes >= 2) return 'patilla'
  if (m.relleno >= 0.5) return 'frente'
  if (m.relleno < 0.2) return 'perfil'
  return 'tres-cuartos'
}

/**
 * Elige hasta 4 fotos para Meshy.
 *  1. Se descartan por nombre las fotos ajenas al lente (estuche, plegado,
 *     ejemplos) y por silueta las de ambiente/modelo y los primeros planos.
 *  2. Frente: la foto clasificada 'frente' más cercana a la portada (en
 *     Shopify la portada a veces es la 3/4). Si no hay, la portada.
 *  3. Luego una 3/4 y un perfil, y si sobra cupo otra 3/4 o perfil.
 */
async function elegirFotos(producto, forzadas) {
  const sku = producto.sku
  let urls = [producto.image_url, ...(producto.gallery_images ?? [])].filter(Boolean)
  urls = [...new Set(urls)]
  if (forzadas?.length) {
    urls = forzadas.map((n) => {
      const url = urls[Number(n) - 1]
      if (!url) throw new Error(`${sku} no tiene foto en la posición ${n} (hay ${urls.length})`)
      return url
    })
  } else {
    urls = urls.filter((u) => !FOTO_AJENA.test(decodeURIComponent(u.split('/').pop() ?? '')))
  }
  if (urls.length === 0) throw new Error(`El producto ${sku} no tiene fotos del lente`)

  const fotos = []
  for (const [i, url] of urls.entries()) {
    let buf
    try {
      buf = await descargar(url, path.join(DIR_TMP, 'src', `${archivoSku(sku)}-${i + 1}.img`))
    } catch (e) {
      // Shopify borró algunas fotos (404): se sigue con las demás.
      log(`  foto #${i + 1} no disponible (${e.message.split(' de ')[0]}), se omite`)
      continue
    }
    const m = await medirSilueta(buf)
    fotos.push({ url, buf, n: i + 1, ...m, vista: clasificarVista(m) })
  }

  if (forzadas?.length) {
    fotos[0].vista = 'frente (forzada)'
    return fotos.slice(0, MAX_FOTOS)
  }

  const utiles = fotos.filter((f) => f.vista !== 'escena' && f.vista !== 'patilla')
  if (utiles.length === 0) throw new Error(`${sku}: ninguna foto sobre fondo blanco sirve (${fotos.map((f) => `#${f.n} ${f.vista}`).join(', ')})`)
  const frente = utiles.find((f) => f.vista === 'frente') ?? utiles[0]
  frente.vista = frente.vista === 'frente' ? 'frente' : `frente (${frente.vista})`
  const resto = utiles.filter((f) => f !== frente)
  const tresCuartos = resto.filter((f) => f.vista === 'tres-cuartos')
  const perfiles = resto.filter((f) => f.vista === 'perfil')

  const elegidas = [frente]
  if (tresCuartos[0]) elegidas.push(tresCuartos[0])
  if (perfiles[0]) elegidas.push(perfiles[0])
  for (const extra of [...tresCuartos.slice(1), ...perfiles.slice(1), ...resto.filter((f) => f.vista === 'frente')]) {
    if (elegidas.length >= MAX_FOTOS) break
    if (!elegidas.includes(extra)) elegidas.push(extra)
  }
  return elegidas.slice(0, MAX_FOTOS)
}

/** Convierte a JPEG (calidad 90, lado máx. 1600) y devuelve data URI. */
async function fotoADataUri(buf) {
  const jpg = await sharp(buf)
    .flatten({ background: '#ffffff' })
    .resize({ width: MAX_LADO_FOTO, height: MAX_LADO_FOTO, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer()
  return `data:image/jpeg;base64,${jpg.toString('base64')}`
}

const TIPO = { sol: 'Anteojos de sol', optico: 'Anteojos ópticos con cristales transparentes', lectura: 'Anteojos de lectura con cristales transparentes' }

/** Color sin el código de modelo que a veces trae color_label ("A15006 Black"). */
const colorDe = (p) => (p.color_label ?? '').replace(/^[A-Z]\d{4,}\s+/, '').trim()

/**
 * Las descripciones de Shopify traen una ficha "Clave: valor" (Material
 * estructura, Color, Color de lente…). Devuelve esos campos en minúscula.
 */
function fichaDe(description) {
  const ficha = {}
  for (const linea of (description ?? '').split('\n')) {
    const m = linea.match(/^\s*(material estructura|material lentes|color de lentes?|color)\s*:\s*(.+?)\s*$/i)
    if (m) ficha[m[1].toLowerCase().replace(/lentes$/, 'lente')] = m[2]
  }
  return ficha
}

/** Prompt de textura: tipo, nombre, color de marco y cristal, material. */
function construirPrompt(p) {
  const ficha = fichaDe(p.description)
  const partes = [`${TIPO[p.kind] ?? 'Anteojos'} ${p.name ?? ''}`.trim()]
  const color = ficha.color ?? colorDe(p)
  if (color) partes.push(`marco color ${color.toLowerCase()}`)
  if (ficha['material estructura']) partes.push(`marco de ${ficha['material estructura'].toLowerCase()}`)
  if (p.kind === 'sol' && ficha['color de lente']) partes.push(`cristales ${ficha['color de lente'].toLowerCase()}`)
  partes.push('patillas del mismo material que el marco', 'acabado realista', 'sin texto ni logos')
  return partes.join(', ').slice(0, 580) + '.'
}

// ---------------------------------------------------------------------------
// Normalización del .glb
// ---------------------------------------------------------------------------

/** Multiplica matriz 4x4 (column-major, como glTF) por un punto. */
function aplicarMatriz(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ]
}

/** Muestra hasta `max` vértices de toda la escena en coordenadas de mundo. */
function muestrearVertices(escena, max = 200_000) {
  const puntos = []
  let total = 0
  const nodos = []
  escena.traverse((n) => nodos.push(n))
  for (const nodo of nodos) {
    const malla = nodo.getMesh()
    if (!malla) continue
    for (const prim of malla.listPrimitives()) total += prim.getAttribute('POSITION')?.getCount() ?? 0
  }
  const paso = Math.max(1, Math.ceil(total / max))
  for (const nodo of nodos) {
    const malla = nodo.getMesh()
    if (!malla) continue
    const m = nodo.getWorldMatrix()
    for (const prim of malla.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')
      if (!pos) continue
      const v = [0, 0, 0]
      for (let i = 0; i < pos.getCount(); i += paso) {
        pos.getElement(i, v)
        puntos.push(aplicarMatriz(m, v[0], v[1], v[2]))
      }
    }
  }
  return puntos
}

/** Multiplica dos matrices 3x3 (filas). */
function mul3(a, b) {
  const r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i][j] += a[i][k] * b[k][j]
  return r
}
const det3 = (m) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
  m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
  m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
const aplicar3 = (m, p) => [
  m[0][0] * p[0] + m[0][1] * p[1] + m[0][2] * p[2],
  m[1][0] * p[0] + m[1][1] * p[1] + m[1][2] * p[2],
  m[2][0] * p[0] + m[2][1] * p[1] + m[2][2] * p[2],
]

/** Matriz de rotación 3x3 → cuaternión [x, y, z, w]. */
function matrizACuaternion(m) {
  const tr = m[0][0] + m[1][1] + m[2][2]
  let x, y, z, w
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2
    w = 0.25 * s; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2
    w = (m[2][1] - m[1][2]) / s; x = 0.25 * s; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2
    w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = 0.25 * s; z = (m[1][2] + m[2][1]) / s
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2
    w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = 0.25 * s
  }
  return [x, y, z, w]
}

/**
 * Decide la rotación (composición de giros de 90°/180°) que lleva el modelo a
 * la convención del probador, a partir de la nube de vértices:
 *  1. Eje más corto de la caja envolvente → Y (alto). Entre los otros dos no
 *     sirve el largo (con patillas extendidas la profundidad puede superar al
 *     ancho, como en topsol-01.glb): se usa el reparto de vértices entre las
 *     dos mitades de cada eje. En X el reparto es simétrico (lado izquierdo y
 *     derecho se espejan); en Z está muy desbalanceado porque el frente
 *     (cristales, aros, puente, plaquetas) concentra casi toda la superficie y
 *     las patillas casi nada. El eje más desbalanceado → Z, el otro → X.
 *  2. Signo de Z: la mitad densa es el frente → debe quedar en +Z.
 *  3. Signo de Y: las patillas se anclan arriba del aro, así que la altura
 *     media de la zona de bisagra (justo detrás del frente) debe quedar por
 *     encima del centro de altura del frente; si no, se gira 180° sobre Z.
 * Devuelve { matriz 3x3, pasos (descripción) }.
 */
function decidirOrientacion(puntos) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const p of puntos) for (let i = 0; i < 3; i++) { if (p[i] < min[i]) min[i] = p[i]; if (p[i] > max[i]) max[i] = p[i] }
  const tam = max.map((v, i) => v - min[i])
  const nombres = ['X', 'Y', 'Z']
  const ejeY = [0, 1, 2].sort((a, b) => tam[a] - tam[b])[0]
  const restantes = [0, 1, 2].filter((i) => i !== ejeY)

  // Desbalance de vértices entre mitades (0 = simétrico, 1 = todo en una mitad).
  const mitades = restantes.map((eje) => {
    const medio = (min[eje] + max[eje]) / 2
    let a = 0, b = 0
    for (const p of puntos) { if (p[eje] < medio) a++; else b++ }
    return { eje, desbalance: Math.abs(a - b) / (a + b), positivaDensa: b > a }
  })
  mitades.sort((u, v) => v.desbalance - u.desbalance)
  const ejeZ = mitades[0].eje
  const ejeX = mitades[1].eje
  const pasos = [
    `tamaño origen: ${tam.map((v, i) => `${nombres[i]}=${v.toFixed(3)}`).join(' ')}`,
    `desbalance por eje: ${mitades.map((m) => `${nombres[m.eje]}=${m.desbalance.toFixed(2)}`).join(' ')}`,
    `ejes origen → destino: ${nombres[ejeX]}→X, ${nombres[ejeY]}→Y, ${nombres[ejeZ]}→Z`,
  ]

  // Permutación: fila i de la matriz toma el eje origen correspondiente.
  let R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  R[0][ejeX] = 1; R[1][ejeY] = 1; R[2][ejeZ] = 1
  if (det3(R) < 0) { R[0][ejeX] = -1; pasos.push('espejo en X para mantener rotación propia') }

  if (!mitades[0].positivaDensa) {
    R = mul3([[-1, 0, 0], [0, 1, 0], [0, 0, -1]], R) // 180° sobre Y
    pasos.push('giro 180° sobre Y (el frente estaba en -Z)')
  }

  // Signo de Y: se mira la patilla justo detrás del frente (zona de bisagra,
  // entre el 34 % y el 55 % de la profundidad desde adelante). No sirve la
  // mitad trasera completa: las puntas de patilla se curvan hacia abajo tras
  // la oreja y arrastran la media por debajo del centro aunque el modelo esté
  // derecho (pasó con M25012 antes de decimar).
  const rot2 = puntos.map((p) => aplicar3(R, p))
  let zz0 = Infinity, zz1 = -Infinity
  for (const p of rot2) { if (p[2] < zz0) zz0 = p[2]; if (p[2] > zz1) zz1 = p[2] }
  const profundidad = zz1 - zz0
  let yFrenteMin = Infinity, yFrenteMax = -Infinity, sumaYBisagra = 0, nBisagra = 0
  for (const p of rot2) {
    const d = zz1 - p[2] // distancia desde el frente
    if (d < profundidad * 0.34) { if (p[1] < yFrenteMin) yFrenteMin = p[1]; if (p[1] > yFrenteMax) yFrenteMax = p[1] }
    else if (d < profundidad * 0.55) { sumaYBisagra += p[1]; nBisagra++ }
  }
  const centroYFrente = (yFrenteMin + yFrenteMax) / 2
  const altoFrente = yFrenteMax - yFrenteMin
  const mediaYBisagra = nBisagra ? sumaYBisagra / nBisagra : centroYFrente
  pasos.push(`alto bisagra=${mediaYBisagra.toFixed(3)} vs centro frente=${centroYFrente.toFixed(3)} (alto frente ${altoFrente.toFixed(3)})`)
  if (mediaYBisagra < centroYFrente - altoFrente * 0.05) {
    R = mul3([[-1, 0, 0], [0, -1, 0], [0, 0, 1]], R) // 180° sobre Z
    pasos.push('giro 180° sobre Z (la bisagra quedaba bajo el centro: modelo invertido)')
  }
  return { matriz: R, pasos }
}

/**
 * Normaliza el .glb crudo de Meshy: orientación, centrado, texturas webp
 * ≤ 1024 px, dedup/prune/weld y cuantización. Devuelve dimensiones finales.
 */
async function normalizarGlb(origen, destino) {
  const io = crearIO()
  const doc = await io.read(origen)
  const raiz = doc.getRoot()
  const escena = raiz.getDefaultScene() ?? raiz.listScenes()[0]
  if (!escena) throw new Error('El .glb no tiene escena')

  // Limpieza de geometría y texturas.
  const contarTris = () => raiz.listMeshes().reduce((s, m) => s + m.listPrimitives().reduce((t, p) => t + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0), 0)
  const trisCrudo = contarTris()
  await doc.transform(dedup(), prune(), weld())
  // Meshy ignora target_polycount con frecuencia: se decima con meshoptimizer
  // hasta ~TRIANGULOS_OBJETIVO conservando la silueta (error máximo 0,1 %).
  if (trisCrudo > TRIANGULOS_OBJETIVO * 1.2) {
    await MeshoptSimplifier.ready
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: TRIANGULOS_OBJETIVO / trisCrudo, error: 0.001, lockBorder: true }))
    log(`  simplificado: ${Math.round(trisCrudo)} → ${Math.round(contarTris())} triángulos`)
  }
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX_LADO, TEX_LADO], quality: TEX_CALIDAD }))

  // Orientación por caja envolvente y nube de vértices.
  const puntos = muestrearVertices(escena)
  const { matriz, pasos } = decidirOrientacion(puntos)
  for (const p of pasos) log('  orientación:', p)

  // Nuevo nodo raíz con la rotación; centrado en el origen después de rotar.
  const nodoRaiz = doc.createNode('ALLISTER_root')
  for (const hijo of escena.listChildren()) {
    escena.removeChild(hijo)
    nodoRaiz.addChild(hijo)
  }
  escena.addChild(nodoRaiz)
  nodoRaiz.setRotation(matrizACuaternion(matriz))
  const b1 = getBounds(escena)
  const centro = b1.max.map((v, i) => (v + b1.min[i]) / 2)
  nodoRaiz.setTranslation(centro.map((c) => -c))

  await doc.transform(quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }))
  await io.write(destino, doc)

  const b = getBounds(escena)
  const dims = b.max.map((v, i) => +(v - b.min[i]).toFixed(4))
  const tamMb = fs.statSync(destino).size / 1024 / 1024
  const tris = contarTris()
  log(`  dimensiones finales x=${dims[0]} y=${dims[1]} z=${dims[2]} | alto/ancho=${(dims[1] / dims[0]).toFixed(2)} prof/ancho=${(dims[2] / dims[0]).toFixed(2)}`)
  log(`  triángulos≈${Math.round(tris)} | texturas: ${raiz.listTextures().map((t) => `${t.getMimeType()} ${t.getSize()?.join('x')}`).join(', ')} | ${tamMb.toFixed(2)} MB`)
  if (dims[1] > dims[0]) log('  AVISO: alto > ancho, revisar orientación')
  if (dims[2] / dims[0] < 0.5 || dims[2] / dims[0] > 1.2) log('  AVISO: profundidad fuera de 0,5–1,2 del ancho, revisar patillas')
  if (tamMb > LIMITE_MB) log(`  AVISO: supera ${LIMITE_MB} MB`)
  return { dims, tamMb: +tamMb.toFixed(2), tris: Math.round(tris) }
}

/**
 * Dibuja tres proyecciones de la nube de vértices (frente XY, lado ZY, arriba
 * XZ) en /tmp/meshy/<nombre>-vistas.png para comprobar a ojo la orientación
 * sin levantar el visor. En "lado" el frente debe quedar a la derecha (+Z) y
 * en "arriba" el frente debe quedar arriba (+Z).
 */
async function dibujarVistas(rutaGlb, salida) {
  const io = crearIO()
  const doc = await io.read(rutaGlb)
  const escena = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]
  const pts = muestrearVertices(escena, 80_000)
  const S = 400
  const ext = pts.reduce((m, p) => Math.max(m, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])), 0)
  const k = (S / 2 - 20) / ext
  const vistas = [['frente: X→ Y↑', 0, 1], ['lado: Z→ (frente a la derecha) Y↑', 2, 1], ['arriba: X→ Z↑ (frente arriba)', 0, 2]]
  const capas = []
  vistas.forEach(([nombre, ax, ay], idx) => {
    const buf = Buffer.alloc(S * S, 255)
    for (const p of pts) {
      const x = Math.round(S / 2 + p[ax] * k)
      const y = Math.round(S / 2 - p[ay] * k)
      if (x >= 0 && x < S && y >= 0 && y < S) buf[y * S + x] = 0
    }
    for (let i = 0; i < S; i++) { buf[(S / 2) * S + i] = Math.min(buf[(S / 2) * S + i], 190); buf[i * S + S / 2] = Math.min(buf[i * S + S / 2], 190) }
    capas.push({ input: buf, raw: { width: S, height: S, channels: 1 }, left: idx * S, top: 0 })
    capas.push({ input: Buffer.from(`<svg width="${S}" height="30"><text x="6" y="20" font-size="14" font-family="sans-serif" fill="red">${nombre}</text></svg>`), left: idx * S, top: 0 })
  })
  await sharp({ create: { width: S * 3, height: S, channels: 3, background: '#fff' } }).composite(capas).png().toFile(salida)
  log(`Vistas: ${salida}`)
}

// ---------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------

function guardarRegistro(entrada) {
  // Varios lotes pueden correr en paralelo: candado simple sobre el archivo.
  const candado = REGISTRO + '.lock'
  let fd = null
  for (let i = 0; i < 100 && fd === null; i++) {
    try { fd = fs.openSync(candado, 'wx') } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100) }
  }
  try {
    let lista = []
    if (fs.existsSync(REGISTRO)) {
      try { lista = JSON.parse(fs.readFileSync(REGISTRO, 'utf8')) } catch { lista = [] }
    }
    lista.push(entrada)
    fs.writeFileSync(REGISTRO, JSON.stringify(lista, null, 2))
  } finally {
    if (fd !== null) { fs.closeSync(fd); fs.unlinkSync(candado) }
  }
}

// ---------------------------------------------------------------------------
// Comandos
// ---------------------------------------------------------------------------

function parsearOpciones(args) {
  const op = { dry: false, modelo: 'latest', geo2k: false, fotos: null, sinSubir: false, local: false, saltarHechos: false, parte: null, tipo: null, posicionales: [] }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--dry') op.dry = true
    else if (a === '--geo2k') op.geo2k = true
    else if (a === '--sin-subir') op.sinSubir = true
    else if (a === '--local') op.local = true
    else if (a === '--tipo') op.tipo = args[++i]
    else if (a === '--saltar-hechos') op.saltarHechos = true
    else if (a === '--parte') { const [pi, pn] = args[++i].split('/').map(Number); op.parte = { i: pi, n: pn } }
    else if (a === '--modelo') op.modelo = args[++i]
    else if (a === '--fotos') op.fotos = args[++i].split(',').map((s) => s.trim()).filter(Boolean)
    else op.posicionales.push(a)
  }
  return op
}

async function cmdGenerar(sku, op) {
  fs.mkdirSync(path.join(DIR_TMP, 'src'), { recursive: true })
  const producto = await leerProducto(sku)
  log(`Producto ${sku}: ${producto.name} | ${producto.kind} | color: ${producto.color_label ?? '—'}`)
  if (producto.model_3d_url) log(`  ya tiene modelo: ${producto.model_3d_url} (se reemplazará)`)

  const fotos = await elegirFotos(producto, op.fotos)
  log('Fotos elegidas:')
  for (const f of fotos) {
    log(`  #${f.n ?? '?'} ${f.vista.padEnd(18)} ratio=${f.ratio.toFixed(2)} relleno=${f.relleno.toFixed(2)} fondo=${f.fondo.toFixed(2)} ${f.url.split('?')[0]}`)
  }
  const prompt = construirPrompt(producto)
  log(`Prompt de textura: ${prompt}`)

  const cuerpo = {
    image_urls: await Promise.all(fotos.map((f) => fotoADataUri(f.buf))),
    ai_model: op.modelo,
    should_texture: true,
    enable_pbr: true,
    texture_resolution: '2k',
    topology: 'triangle',
    target_polycount: 40000,
    texture_prompt: prompt,
    remove_lighting: true,
    image_enhancement: true,
    target_formats: ['glb'],
  }
  if (op.geo2k) cuerpo.geometry_resolution = '2k'
  log(`Parámetros: ai_model=${cuerpo.ai_model}${op.geo2k ? ' geometry_resolution=2k' : ''} | ${fotos.length} imágenes, ${(JSON.stringify(cuerpo).length / 1024).toFixed(0)} KB de petición`)

  if (op.dry) {
    log('--dry: no se crea la tarea.')
    return null
  }

  const balanceAntes = await meshyBalance()
  log(`Balance Meshy antes: ${balanceAntes} créditos`)
  const taskId = await meshyCrearTarea(cuerpo)
  log(`Tarea creada: ${taskId}`)
  const tarea = await meshyEsperar(taskId)
  const consumidos = tarea.consumed_credits ?? null
  const balanceDespues = await meshyBalance()
  log(`Tarea lista. consumed_credits=${consumidos ?? 'n/d'} | balance ahora: ${balanceDespues} (gastados ${balanceAntes - balanceDespues})`)

  const rutaRaw = path.join(DIR_TMP, `${archivoSku(sku)}.raw.glb`)
  const rutaGlb = path.join(DIR_TMP, `${archivoSku(sku)}.glb`)
  const rutaPng = path.join(DIR_TMP, `${archivoSku(sku)}.png`)
  if (!tarea.model_urls?.glb) throw new Error('La tarea no trae model_urls.glb')
  const crudo = await descargar(tarea.model_urls.glb, rutaRaw)
  log(`Crudo descargado: ${(crudo.length / 1024 / 1024).toFixed(2)} MB → ${rutaRaw}`)
  if (tarea.thumbnail_url) {
    const th = await descargar(tarea.thumbnail_url, rutaPng + '.tmp')
    await sharp(th).png().toFile(rutaPng)
    fs.unlinkSync(rutaPng + '.tmp')
    log(`Thumbnail: ${rutaPng}`)
  }

  log('Normalizando...')
  const info = await normalizarGlb(rutaRaw, rutaGlb)
  // Lente de cristal: separa la lente y le pone vidrio tintado (ver glb-lentes-cristal.mjs).
  await cristalizar(rutaGlb, sku)

  let publica = null
  if (!op.sinSubir) {
    publica = await subirGlb(sku, rutaGlb, op.local)
    log(`Publicado: ${publica}`)
  }
  const entrada = {
    sku,
    taskId,
    ai_model: op.modelo,
    fotos: fotos.map((f) => f.url.split('?')[0]),
    creditos: consumidos ?? balanceAntes - balanceDespues,
    balance: balanceDespues,
    fecha: new Date().toISOString(),
    dimensiones: info.dims,
    triangulos: info.tris,
    tamMb: info.tamMb,
    url: publica,
  }
  guardarRegistro(entrada)
  return entrada
}

/**
 * Color del cristal medido en la foto de portada del producto (fondo blanco,
 * lente de frente): se busca la caja de los lentes (píxeles no blancos) y se
 * muestrea el centro de la lente IZQUIERDA (la derecha suele llevar el sticker
 * UV). Espejo: media de la mitad más saturada, llevada a brillo alto (es el
 * color del reflejo). Ahumado: media de los píxeles medios (sin el negro del
 * marco ni los brillos), oscurecida. Devuelve null si la foto no sirve.
 */
async function tinteDesdeFoto(imageUrl, espejo) {
  if (!imageUrl) return null
  try {
    const buf = Buffer.from(await (await fetch(imageUrl)).arrayBuffer())
    const { data, info } = await sharp(buf).rotate().resize(600, 600, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true })
    const W = info.width, H = info.height, ch = info.channels
    let x0 = W, x1 = 0, y0 = H, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * ch; const l = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255; if (l < 0.82) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y } }
    const bw = x1 - x0, bh = y1 - y0
    if (bw < W * 0.3 || bh < 10) return null
    const cx = x0 + bw * 0.27, cy = y0 + bh * 0.45, r = bw * 0.05
    const px = []
    for (let y = Math.round(cy - r); y <= cy + r; y++) for (let x = Math.round(cx - r); x <= cx + r; x++) { if (x < 0 || y < 0 || x >= W || y >= H) continue; const o = (y * W + x) * ch; px.push([data[o] / 255, data[o + 1] / 255, data[o + 2] / 255]) }
    if (px.length < 50) return null
    const sat = (p) => Math.max(...p) - Math.min(...p)
    const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]
    const mean = (a) => [0, 1, 2].map((j) => a.reduce((s, p) => s + p[j], 0) / a.length)
    if (espejo) {
      const m = mean([...px].sort((a, b) => sat(b) - sat(a)).slice(0, Math.floor(px.length * 0.5)))
      const v = Math.max(...m)
      if (v < 0.2 || sat(m) < 0.06) return null
      return m.map((x) => (x / v) * 0.92)
    }
    const ordenados = [...px].sort((a, b) => lum(a) - lum(b))
    const m = mean(ordenados.slice(Math.floor(px.length * 0.15), Math.floor(px.length * 0.6)))
    if (lum(m) > 0.75) return null // blanco: no cayó en la lente
    const t = m.map((x) => Math.max(0.03, x * 0.55))
    // Un cristal gris nunca es claro: si midió claro fue un reflejo (M21077).
    if (sat(t) < 0.05 && lum(t) > 0.22) { const k = 0.16 / lum(t); return t.map((x) => x * k) }
    return t
  } catch {
    return null
  }
}

/**
 * Color del cristal de sol según el color del producto. La textura que hornea
 * la IA trae reflejos de la foto y da tintes falsos, así que manda el dato del
 * producto. En Allister el color_label mezcla marco y cristal ("Negro / Azul
 * Espejado", "Black"): solo se usa si nombra el cristal (espejado, verde…).
 */
function tinteDesdeColor(color) {
  const c = (color || '').toLowerCase()
  if (!c) return null
  // Espejo: el color base es el color del REFLEJO (metal), vivo y luminoso.
  if (/espej/.test(c)) {
    if (/azul|celeste|blue/.test(c)) return [0.18, 0.5, 0.92]
    if (/naranj|orange|rojo|red/.test(c)) return [0.95, 0.36, 0.08]
    if (/verde|green/.test(c)) return [0.3, 0.7, 0.45]
    if (/dorad|gold/.test(c)) return [0.9, 0.7, 0.25]
    if (/plat|silver|gris/.test(c)) return [0.75, 0.78, 0.82]
    if (/rosa|pink|violet|morad/.test(c)) return [0.85, 0.45, 0.7]
    return [0.45, 0.6, 0.75]
  }
  if (/lentes? verde|\bg-?15\b/.test(c)) return [0.12, 0.26, 0.18]
  if (/lentes? (caf|marr|brown)|gradient|degrad/.test(c)) return [0.3, 0.18, 0.1]
  if (/lentes? (azul|blue)/.test(c)) return [0.12, 0.2, 0.34]
  if (/lentes? (gris|grey|gray|humo|negr)/.test(c)) return [0.13, 0.14, 0.15]
  return null
}

/**
 * Ejecuta glb-lentes-cristal.mjs sobre el .glb (in place). Si falla, deja el
 * modelo opaco y avisa.
 *  - Sol: cristal ahumado con el tinte medido en la portada (o la paleta);
 *    espejado si el color lo dice.
 *  - Óptico y lectura: cristal transparente apenas tintado (filtro azul:
 *    un toque azulado), casi sin opacidad.
 */
async function cristalizar(rutaGlb, sku) {
  const { spawnSync } = await import('node:child_process')
  const salida = rutaGlb + '.cristal.glb'
  const args = [path.join(RAIZ, 'scripts', 'glb-lentes-cristal.mjs'), rutaGlb, salida]
  if (sku) {
    const fila = await conDb(async (db) => (await db.query('select kind, name, color_label, image_url, description from products where sku = $1', [sku])).rows[0])
    const ficha = fichaDe(fila?.description)
    // El color de lente de la ficha manda; si no hay, el color_label (a veces "Negro / Azul Espejado").
    const color = ficha['color de lente'] ? `lentes ${ficha['color de lente']} ${/espej/i.test(fila?.color_label ?? '') ? fila.color_label : ''}` : (fila?.color_label ?? '')
    const texto = `${fila?.name ?? ''} ${color} ${fila?.description ?? ''}`
    if (fila?.kind === 'sol') {
      const espejo = /espej/i.test(color)
      if (espejo) args.push('--espejo')
      const tinte = (espejo ? null : await tinteDesdeFoto(fila?.image_url, false)) ?? tinteDesdeColor(color)
      if (tinte) args.push('--tinte', tinte.map((x) => x.toFixed(3)).join(','))
    } else {
      const azul = /blue light|filtro azul|anti.?blue/i.test(texto)
      args.push('--tinte', azul ? '0.86,0.92,1' : '0.95,0.96,0.97', '--alpha', '0.14')
    }
    const marco = `${ficha['material estructura'] ?? ''} ${ficha.color ?? fila?.color_label ?? ''}`
    const esMetal = /metal|aviador|plata|plateado|dorad|acero|alambre|titanio|gun\b/i.test(marco) && !/acetato|tr-?90|policarbonato/i.test(ficha['material estructura'] ?? '')
    if (!esMetal) args.push('--marco-plastico')
    if (esMetal && /dorad|gold|oro/i.test(marco)) args.push('--tinte-marco', '1,0.8,0.48')
    args.push('--suavizar', '4', '--median', '3')
  }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' })
  const out = (r.stdout || '').split('\n').filter((l) => /lente:|frente en|ok /.test(l)).join(' | ')
  if (r.status === 0 && fs.existsSync(salida)) { fs.renameSync(salida, rutaGlb); log(`Lente de cristal: ${out}`) }
  else log(`Lente de cristal: FALLÓ (${(r.stderr || '').split('\n').filter((l) => l && !/objc/.test(l)).slice(-1)[0] ?? 'sin detalle'}); se deja opaco`)
}

async function cmdNormalizar(sku) {
  const rutaRaw = path.join(DIR_TMP, `${archivoSku(sku)}.raw.glb`)
  if (!fs.existsSync(rutaRaw)) throw new Error(`No existe ${rutaRaw}`)
  return normalizarGlb(rutaRaw, path.join(DIR_TMP, `${archivoSku(sku)}.glb`))
}

/** SKU con .raw.glb ya generado (pagado) en DIR_TMP, aunque no se haya publicado. */
async function skusConCrudo() {
  const archivos = new Set(fs.existsSync(DIR_TMP) ? fs.readdirSync(DIR_TMP).filter((f) => f.endsWith('.raw.glb')) : [])
  const todos = (await conDb((db) => db.query('select sku from products'))).rows.map((r) => r.sku)
  return todos.filter((sku) => archivos.has(`${archivoSku(sku)}.raw.glb`))
}

/** SKU que ya tienen modelo (columna en la DB, manifiesto local o crudo pagado). */
async function skusConModelo() {
  const hechos = new Set([...Object.keys(manifiestoLocal()), ...(await skusConCrudo())])
  if (await hayColumnaModelo()) {
    for (const r of (await conDb((db) => db.query('select sku from products where model_3d_url is not null'))).rows) hechos.add(r.sku)
  }
  return hechos
}

/** Reproceso sin créditos: normalizar desde el .raw.glb → lente de cristal → publicar. */
async function cmdReprocesar(skus, op = {}) {
  if (skus.length === 1 && skus[0] === 'TODOS') skus = [...(await skusConModelo())].sort()
  // `crudos`: todo lo generado con --sin-subir que falta publicar (p. ej. tras aplicar la migración 0003).
  if (skus.length === 1 && skus[0] === 'CRUDOS') skus = (await skusConCrudo()).sort()
  if (op.parte) skus = skus.filter((_, idx) => idx % op.parte.n === op.parte.i)
  const hechos = [], saltados = []
  for (const sku of skus) {
    const rutaRaw = path.join(DIR_TMP, `${archivoSku(sku)}.raw.glb`)
    if (!fs.existsSync(rutaRaw)) { log(`${sku}: sin .raw.glb, se salta`); saltados.push(sku); continue }
    log(`=== ${sku}`)
    const rutaGlb = path.join(DIR_TMP, `${archivoSku(sku)}.glb`)
    await normalizarGlb(rutaRaw, rutaGlb)
    await cristalizar(rutaGlb, sku)
    if (!op.sinSubir) log(`Publicado: ${await subirGlb(sku, rutaGlb, op.local)}`)
    hechos.push(sku)
  }
  log(`REPROCESO LISTO: ${hechos.length} listos${saltados.length ? `, saltados: ${saltados.join(', ')}` : ''}`)
}

async function cmdSubir(sku, op) {
  const rutaGlb = path.join(DIR_TMP, `${archivoSku(sku)}.glb`)
  if (!fs.existsSync(rutaGlb)) throw new Error(`No existe ${rutaGlb}`)
  log(`Publicado: ${await subirGlb(sku, rutaGlb, op.local)}`)
}

/** Varios SKU en serie; reintenta ante 429 (rate limit) con espera creciente. */
async function cmdLote(skus, op) {
  if (skus.length === 1 && skus[0] === 'FALTANTES') {
    // Productos activos con foto; los que ya tienen modelo se filtran abajo.
    const filtroTipo = op.tipo ? ' and kind = $1' : ''
    skus = await conDb(async (db) => (await db.query(
      `select sku from products where active and image_url is not null${filtroTipo} order by sku`,
      op.tipo ? [op.tipo] : [],
    )).rows.map((r) => r.sku))
    op.saltarHechos = true
  }
  if (op.saltarHechos) {
    const hechos = await skusConModelo()
    const antes = skus.length
    skus = skus.filter((s) => !hechos.has(s))
    if (antes !== skus.length) log(`Se saltan ${antes - skus.length} con modelo; quedan ${skus.length}`)
  }
  if (op.parte) {
    skus = skus.filter((_, idx) => idx % op.parte.n === op.parte.i)
    log(`Parte ${op.parte.i}/${op.parte.n}: ${skus.length} SKU`)
  }
  const resumen = []
  for (const sku of skus) {
    let intento = 0
    for (;;) {
      try {
        log(`=== ${sku} (intento ${intento + 1}) ===`)
        const r = await cmdGenerar(sku, op)
        resumen.push({ sku, ok: true, creditos: r?.creditos ?? 0, url: r?.url ?? null })
        break
      } catch (e) {
        if (e instanceof ErrorMeshy && e.status === 429 && intento < 5) {
          const espera = 30_000 * 2 ** intento
          log(`  429 rate limit; reintento en ${espera / 1000} s`)
          await dormir(espera)
          intento++
          continue
        }
        if (e instanceof ErrorMeshy && e.status === 402) {
          log('  402: sin créditos, se detiene el lote')
          resumen.push({ sku, ok: false, error: e.message })
          return resumen
        }
        log(`  ERROR en ${sku}: ${e.message}`)
        resumen.push({ sku, ok: false, error: e.message })
        break
      }
    }
  }
  log('Resumen del lote:')
  for (const r of resumen) log(`  ${r.sku}: ${r.ok ? `ok (${r.creditos} créditos) ${r.url ?? ''}` : `falló: ${r.error}`}`)
  return resumen
}

async function main() {
  cargarEnv()
  fs.mkdirSync(DIR_TMP, { recursive: true })
  const [comando, ...resto] = process.argv.slice(2)
  const op = parsearOpciones(resto)
  const arg = op.posicionales[0]
  switch (comando) {
    case 'generar':
      if (!arg) throw new Error('Falta el SKU')
      await cmdGenerar(arg.toUpperCase(), op)
      break
    case 'lote':
      if (!arg) throw new Error('Faltan los SKU (separados por coma)')
      await cmdLote(arg.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean), op)
      break
    case 'normalizar':
      if (!arg) throw new Error('Falta el SKU')
      await cmdNormalizar(arg.toUpperCase())
      break
    case 'subir':
      if (!arg) throw new Error('Falta el SKU')
      await cmdSubir(arg.toUpperCase(), op)
      break
    case 'reprocesar':
      if (!arg) throw new Error('Faltan los SKU (separados por coma) o `todos`')
      await cmdReprocesar(arg.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean), op)
      break
    case 'vistas':
      if (!arg) throw new Error('Falta el SKU')
      await dibujarVistas(path.join(DIR_TMP, `${archivoSku(arg.toUpperCase())}.glb`), path.join(DIR_TMP, `${archivoSku(arg.toUpperCase())}-vistas.png`))
      break
    case 'balance':
      log(`Balance Meshy: ${await meshyBalance()} créditos`)
      break
    default:
      console.log('Uso: node scripts/meshy-3d.mjs <generar|lote|normalizar|subir|reprocesar|vistas|balance> ... (ver cabecera del archivo)')
      process.exitCode = 1
  }
}

main().catch((e) => {
  console.error('ERROR:', e.message)
  process.exitCode = 1
})
