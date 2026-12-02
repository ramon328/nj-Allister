import * as THREE from 'three'

/**
 * Deja presentable la malla de cristal que sale de glb-lentes-cristal. Viene
 * de un escaneo de IA y trae dos defectos que se notan en los espejados:
 *
 * - Normales de facetas: cada triángulo del borde refleja distinto y la lente
 *   se ve "serruchada". Aquí se reemplazan por las de una lente curva ideal
 *   (la normal media de cada lente, inclinándose suave hacia el borde), así el
 *   reflejo corre parejo como en un cristal de verdad.
 * - Borde irregular con una ranura contra el marco: cada lente se agranda un
 *   poco en su propio plano para que el borde quede metido bajo la montura.
 *
 * Trabaja por lente (componentes conexas), porque la malla trae las dos juntas.
 */
export function prepararLente(geo: THREE.BufferGeometry, { agrandar = 1.035, curva = 0.22 } = {}) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const n = pos.count
  if (n < 6) return
  const index = geo.getIndex()
  const tri = index ? (index.array as ArrayLike<number>) : Array.from({ length: n }, (_, i) => i)

  // Vértices duplicados en las costuras: se unen por posición cuantizada.
  const box = new THREE.Box3().setFromBufferAttribute(pos)
  const q = Math.max(box.max.x - box.min.x, 1e-6) / 4000
  const claves = new Map<string, number>()
  const nodo = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos.getX(i) / q)},${Math.round(pos.getY(i) / q)},${Math.round(pos.getZ(i) / q)}`
    let id = claves.get(k)
    if (id === undefined) { id = claves.size; claves.set(k, id) }
    nodo[i] = id
  }
  const padre = new Int32Array(claves.size).map((_, i) => i)
  const raiz = (a: number): number => { while (padre[a] !== a) { padre[a] = padre[padre[a]]; a = padre[a] } return a }
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = raiz(nodo[tri[t]]), b = raiz(nodo[tri[t + 1]]), c = raiz(nodo[tri[t + 2]])
    padre[b] = a; padre[raiz(c)] = a
  }

  // Normal media (ponderada por área) y centro de cada lente.
  type Lente = { centro: THREE.Vector3; normal: THREE.Vector3; vertices: number[] }
  const lentes = new Map<number, Lente>()
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), cruz = new THREE.Vector3()
  for (let i = 0; i < n; i++) {
    const r = raiz(nodo[i])
    let l = lentes.get(r)
    if (!l) { l = { centro: new THREE.Vector3(), normal: new THREE.Vector3(), vertices: [] }; lentes.set(r, l) }
    l.vertices.push(i)
    l.centro.x += pos.getX(i); l.centro.y += pos.getY(i); l.centro.z += pos.getZ(i)
  }
  for (let t = 0; t + 2 < tri.length; t += 3) {
    va.fromBufferAttribute(pos, tri[t]); vb.fromBufferAttribute(pos, tri[t + 1]); vc.fromBufferAttribute(pos, tri[t + 2])
    cruz.subVectors(vc, vb).cross(vb.clone().sub(va).negate())
    lentes.get(raiz(nodo[tri[t]]))!.normal.add(cruz)
  }

  const normales = new Float32Array(n * 3)
  const d = new THREE.Vector3(), plano = new THREE.Vector3(), nn = new THREE.Vector3()
  for (const l of lentes.values()) {
    l.centro.divideScalar(l.vertices.length)
    if (l.normal.lengthSq() < 1e-12) l.normal.set(0, 0, 1)
    l.normal.normalize()
    // Radio de la lente en su plano, para que la curva no dependa del tamaño.
    let radio = 1e-6
    for (const i of l.vertices) {
      d.fromBufferAttribute(pos, i).sub(l.centro)
      plano.copy(d).addScaledVector(l.normal, -d.dot(l.normal))
      radio = Math.max(radio, plano.length())
    }
    // Restos sueltos (motas del escaneo junto al marco): se colapsan a un punto.
    // Con normales de lente curva quedaban como rayas oscuras en el espejo.
    if (l.vertices.length < n * 0.05) {
      for (const i of l.vertices) { pos.setXYZ(i, l.centro.x, l.centro.y, l.centro.z); normales.set([l.normal.x, l.normal.y, l.normal.z], i * 3) }
      continue
    }
    for (const i of l.vertices) {
      d.fromBufferAttribute(pos, i).sub(l.centro)
      const alto = d.dot(l.normal)
      plano.copy(d).addScaledVector(l.normal, -alto)
      pos.setXYZ(i, l.centro.x + l.normal.x * alto + plano.x * agrandar, l.centro.y + l.normal.y * alto + plano.y * agrandar, l.centro.z + l.normal.z * alto + plano.z * agrandar)
      nn.copy(l.normal).addScaledVector(plano, curva / radio).normalize()
      normales[i * 3] = nn.x; normales[i * 3 + 1] = nn.y; normales[i * 3 + 2] = nn.z
    }
  }
  pos.needsUpdate = true
  geo.setAttribute('normal', new THREE.BufferAttribute(normales, 3))
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
}

/** Color que debería tener el marco según la ficha del producto. */
/** `forzar`: variante cuyo .glb trae la textura del modelo base de otro color. */
export type MarcoFicha = { hex: string; metal: boolean; transparente: boolean; forzar?: boolean }

/**
 * Qué tan lejos está la textura del marco del color de la ficha: distancia
 * media (sRGB 0..1) punto a punto y fracción de puntos de color vivo, leída en los vértices de la malla (sus UV),
 * no en toda la imagen, porque el atlas de la IA trae zonas vacías. Punto a
 * punto y no el color medio: un carey promedia oscuro y pasaría por "negro".
 * Null si no hay textura legible.
 */
function distanciaAlColor(root: THREE.Object3D, objetivo: THREE.Color): { media: number; colorida: number } | null {
  let suma = 0, n = 0, vivos = 0
  const lienzos = new Map<unknown, ImageData | null>()
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
    if (!mat || mat.name === 'lente-cristal' || !mat.map?.image) return
    const img = mat.map.image as CanvasImageSource & { width: number; height: number }
    if (!lienzos.has(img)) {
      try {
        const c = document.createElement('canvas'); c.width = 128; c.height = 128
        const ctx = c.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(img, 0, 0, 128, 128)
        lienzos.set(img, ctx.getImageData(0, 0, 128, 128))
      } catch { lienzos.set(img, null) }
    }
    const datos = lienzos.get(img)
    const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute | undefined
    if (!datos || !uv) return
    const paso = Math.max(1, Math.floor(uv.count / 3000))
    for (let i = 0; i < uv.count; i += paso) {
      const x = Math.min(127, Math.max(0, Math.floor(uv.getX(i) * 128)))
      const y = Math.min(127, Math.max(0, Math.floor((mat.map.flipY ? 1 - uv.getY(i) : uv.getY(i)) * 128)))
      const k = (y * 128 + x) * 4
      const r = datos.data[k] / 255, g = datos.data[k + 1] / 255, b = datos.data[k + 2] / 255
      suma += Math.hypot(r - objetivo.r, g - objetivo.g, b - objetivo.b)
      // Punto de color vivo (las manchas naranjas de un carey, por ejemplo).
      if (Math.max(r, g, b) - Math.min(r, g, b) > 0.25) vivos++
      n++
    }
  })
  return n ? { media: suma / n, colorida: vivos / n } : null
}

/**
 * Deja el marco del color de la ficha. Los .glb de la IA a veces traen el
 * marco de otro color (una foto oscura, o una variante que reusa la textura
 * del modelo base): un "Azul / Espejo azul" salía negro. Si la textura ya se
 * parece al color de la ficha (carey, bicolor, metal) se respeta con todo su
 * detalle; si no, el marco se repinta liso como acetato pulido o metal.
 * Crea materiales nuevos: no toca los de la caché.
 */
export function ajustarMarco(root: THREE.Object3D, esperado: MarcoFicha) {
  // Comparación en sRGB, como se ve en pantalla (la textura viene en sRGB).
  const objetivo = new THREE.Color(esperado.hex).convertLinearToSRGB()
  // Medido en ~40 modelos: un marco negro fiel queda entre 0,17 y 0,44 (brillos
  // horneados) con menos de 10 % de puntos de color vivo; uno claro con
  // textura oscura pasa de 0,7, y un "negro" con la textura colorida de otro
  // color pasa del 18 %.
  if (!esperado.forzar) {
    const d = distanciaAlColor(root, objetivo)
    if (!d) return
    const oscuro = objetivo.r * 0.3 + objetivo.g * 0.59 + objetivo.b * 0.11 < 0.15
    if (!(d.media > 0.5 || (oscuro && d.colorida > 0.18))) return
  }
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (mats.some((m) => m.name === 'lente-cristal')) return
    const nuevo = (m: THREE.Material) => {
      const src = m as THREE.MeshPhysicalMaterial
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(esperado.hex),
        roughness: esperado.metal ? 0.25 : 0.32,
        metalness: esperado.metal ? 1 : 0.05,
        clearcoat: esperado.metal ? 0 : 0.6,
        clearcoatRoughness: 0.18,
        transparent: esperado.transparente,
        opacity: esperado.transparente ? 0.72 : 1,
        envMapIntensity: src.envMapIntensity ?? 0.8,
        side: src.side,
        dithering: true,
      })
    }
    mesh.material = (Array.isArray(mesh.material) ? mats.map(nuevo) : nuevo(mats[0])) as never
  })
}
