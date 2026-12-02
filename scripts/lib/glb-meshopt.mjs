// Compresión SIN PÉRDIDA de .glb con meshopt (EXT_meshopt_compression).
//
// Quita los vértices repetidos exactos, los numera en orden de primer uso y
// codifica todo como un zip: al decodificar se recupera la misma geometría,
// número por número. No cuantiza ni simplifica nada, las texturas no se tocan
// y los triángulos quedan en el MISMO orden: el cristal es semitransparente y
// cambiar el orden de dibujo cambiaba levemente cómo se ve la almohadilla de
// la nariz a través de él. Así el render es idéntico al original. El probador
// y el visor traen el decodificador (MeshoptDecoder en GLTFLoader).
//
// `comprimirSinPerdida` además lo DEMUESTRA: decodifica el resultado y compara
// triángulo por triángulo, en orden, con todos sus atributos en precisión
// completa, y cada textura byte a byte. Si algo no calza, lanza y no se usa.
import { NodeIO, PropertyType } from '@gltf-transform/core'
import { prune } from '@gltf-transform/functions'
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

await MeshoptEncoder.ready
await MeshoptDecoder.ready

/** NodeIO que lee y escribe .glb comprimidos con meshopt. Usar en todos los scripts. */
export function crearIO() {
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
}

export function yaComprimido(doc) {
  return doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression')
}

/** Huella exacta de la geometría: cada triángulo con todos los atributos de sus 3 vértices. */
function huella(doc) {
  const prims = []
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const p of mesh.listPrimitives()) {
      const sem = p.listSemantics().slice().sort()
      const attrs = sem.map((s) => p.getAttribute(s))
      const n = p.getAttribute('POSITION').getCount()
      const el = []
      const claves = new Array(n)
      for (let v = 0; v < n; v++) {
        let k = ''
        for (const a of attrs) { a.getElement(v, el); k += el.join(',') + ';' }
        claves[v] = k
      }
      const idx = p.getIndices()
      const total = idx ? idx.getCount() : n
      // Triángulos en el orden en que se dibujan. Dentro de cada uno se admite
      // solo rotar (A,B,C → B,C,A: el códec de meshopt lo hace), que es el
      // mismo triángulo con la misma cara visible; voltearlo no se admite.
      const tris = new Array(total / 3)
      for (let t = 0; t < total; t += 3) {
        const tri = [0, 1, 2].map((j) => claves[idx ? idx.getScalar(t + j) : t + j])
        tris[t / 3] = [0, 1, 2].map((r) => [tri[r], tri[(r + 1) % 3], tri[(r + 2) % 3]].join('|')).sort()[0]
      }
      prims.push({ mesh: mesh.getName(), material: p.getMaterial()?.getName() ?? null, sem: sem.join(','), mode: p.getMode(), tris, total })
    }
  }
  const texturas = doc.getRoot().listTextures().map((t) => Buffer.from(t.getImage() ?? []).toString('base64'))
  return { prims, texturas }
}

function igual(a, b) {
  if (a.prims.length !== b.prims.length) return 'distinto número de primitivas'
  for (let i = 0; i < a.prims.length; i++) {
    const x = a.prims[i], y = b.prims[i]
    if (x.mesh !== y.mesh || x.material !== y.material || x.sem !== y.sem || x.mode !== y.mode) return `primitiva ${i}: malla/material/atributos distintos`
    if (x.total !== y.total) return `primitiva ${i}: distinto número de triángulos`
    for (let t = 0; t < x.tris.length; t++) if (x.tris[t] !== y.tris[t]) return `primitiva ${i}: el triángulo ${t} cambió`
  }
  if (a.texturas.length !== b.texturas.length || a.texturas.some((t, i) => t !== b.texturas[i])) return 'texturas distintas'
  return null
}

/**
 * Junta los vértices idénticos (todos los atributos iguales, bit a bit) y los
 * numera en el orden en que los usan los triángulos, sin mover ningún
 * triángulo. Los índices quedan casi correlativos y meshopt los comprime mucho.
 */
function unirVertices(doc, prim) {
  const idx = prim.getIndices()
  if (!idx || prim.getMode() !== 4) return
  const sems = prim.listSemantics()
  const attrs = sems.map((s) => prim.getAttribute(s))
  const n = attrs[0].getCount()
  // Clave exacta por vértice: los bytes de cada atributo.
  const bytes = attrs.map((a) => { const arr = a.getArray(); return { u8: new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), paso: a.getElementSize() * a.getComponentSize() } })
  const clave = (v) => bytes.map(({ u8, paso }) => Buffer.from(u8.subarray(v * paso, (v + 1) * paso)).toString('base64')).join('|')
  const nuevoDe = new Map() // clave → índice nuevo
  const viejoDe = [] // índice nuevo → vértice original
  const total = idx.getCount()
  const indices = new Uint32Array(total)
  for (let t = 0; t < total; t++) {
    const v = idx.getScalar(t)
    const k = clave(v)
    let nv = nuevoDe.get(k)
    if (nv === undefined) { nv = viejoDe.length; nuevoDe.set(k, nv); viejoDe.push(v) }
    indices[t] = nv
  }
  if (viejoDe.length === n && viejoDe.every((v, i) => v === i)) return
  const buffer = idx.getBuffer()
  sems.forEach((s, i) => {
    const a = attrs[i]
    const tam = a.getElementSize()
    const src = a.getArray()
    const dst = new src.constructor(viejoDe.length * tam)
    viejoDe.forEach((v, j) => dst.set(src.subarray(v * tam, (v + 1) * tam), j * tam))
    const nuevo = doc.createAccessor().setType(a.getType()).setArray(dst).setNormalized(a.getNormalized()).setBuffer(a.getBuffer() ?? buffer)
    prim.setAttribute(s, nuevo)
  })
  const ArrIdx = viejoDe.length <= 65535 ? Uint16Array : Uint32Array
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(ArrIdx.from(indices)).setBuffer(buffer))
}

/** Null si los dos .glb tienen la misma geometría y texturas; si no, qué cambió. */
export async function diferencia(a, b) {
  const io = crearIO()
  return igual(huella(await io.readBinary(new Uint8Array(a))), huella(await io.readBinary(new Uint8Array(b))))
}

/**
 * Devuelve el .glb comprimido sin pérdida, verificado contra el original.
 * `{ buffer, antes, despues }` en bytes. Lanza si no se puede demostrar igualdad.
 */
export async function comprimirSinPerdida(original) {
  const io = crearIO()
  const docOriginal = await io.readBinary(new Uint8Array(original))
  if (yaComprimido(docOriginal)) return { buffer: Buffer.from(original), antes: original.byteLength, despues: original.byteLength, yaEstaba: true }
  const doc = await io.readBinary(new Uint8Array(original))
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) unirVertices(doc, p)
  // Fuera los accesores viejos que dejó unirVertices (solo eso; nada más se poda).
  await doc.transform(prune({ propertyTypes: [PropertyType.ACCESSOR] }))
  // QUANTIZE = codificación sin filtros con pérdida (los filtros son el modo FILTER).
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  const salida = Buffer.from(await io.writeBinary(doc))
  const problema = await diferencia(original, salida)
  if (problema) throw new Error(`la compresión no es idéntica al original: ${problema}`)
  return { buffer: salida, antes: original.byteLength, despues: salida.byteLength, yaEstaba: false }
}
