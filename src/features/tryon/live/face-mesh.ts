import * as THREE from 'three'

/**
 * Malla canónica de MediaPipe: 468 vértices y 898 triángulos, en el mismo
 * espacio que la matriz de pose. Sirve de oclusor: se dibuja sólo en el búfer
 * de profundidad para que las patillas desaparezcan detrás de la cara y las
 * sienes, que es lo que separa un filtro creíble de una calcomanía.
 */
const CANONICAL_URL = '/models/mediapipe/canonical-face.json'

/** Esquinas externas de los ojos, los mismos índices que usa el rastreador. */
export const CANON_EYE_RIGHT = 33
export const CANON_EYE_LEFT = 263
/** Sienes (borde de la cara a la altura de los ojos): miden el ancho de la cabeza. */
export const CANON_TEMPLE_RIGHT = 127
export const CANON_TEMPLE_LEFT = 356

export type CanonicalFace = {
  positions: Float32Array
  indices: Uint16Array
  eyeRight: THREE.Vector3
  eyeLeft: THREE.Vector3
  templeRight: THREE.Vector3
  templeLeft: THREE.Vector3
}

let cache: Promise<CanonicalFace> | null = null

export function loadCanonicalFace(): Promise<CanonicalFace> {
  cache ??= fetch(CANONICAL_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`No se pudo cargar la malla facial (${r.status})`)
      return r.json() as Promise<{ positions: number[]; indices: number[] }>
    })
    .then((data) => {
      const positions = new Float32Array(data.positions)
      const at = (i: number) => new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
      return {
        positions,
        indices: new Uint16Array(data.indices),
        eyeRight: at(CANON_EYE_RIGHT),
        eyeLeft: at(CANON_EYE_LEFT),
        templeRight: at(CANON_TEMPLE_RIGHT),
        templeLeft: at(CANON_TEMPLE_LEFT),
      }
    })
    .catch((e) => {
      cache = null
      throw e
    })
  return cache
}

/** Geometría compartida por todas las caras: los vértices no cambian, sólo la pose. */
export function buildOccluderGeometry(face: CanonicalFace): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(face.positions, 3))
  g.setIndex(new THREE.BufferAttribute(face.indices, 1))
  g.computeVertexNormals()
  return g
}

/**
 * Volumen de la cabeza para tapar las patillas. La malla facial sola no sirve:
 * es una superficie abierta y la patilla se dibujaba por delante de la oreja.
 *
 * Es un elipsoide con el frente recortado. El recorte es lo importante: un
 * elipsoide entero, al ser lo bastante ancho para cubrir las orejas, se comía
 * parte de la montura en cuanto la cabeza giraba. Aquí no existe nada por
 * delante del plano de corte, así que los cristales no se pueden tapar nunca, y
 * de ese plano hacia la nuca el volumen es ancho y oculta la patilla entera.
 */
const SKULL = {
  center: new THREE.Vector3(0, 2, -4.5),
  radius: new THREE.Vector3(8.6, 9.5, 7),
  /** Plano de corte, en unidades de la cara canónica: detrás de los cristales
   *  (z≈4,5) y delante de las orejas (z≈-2,4). */
  cutZ: 1,
}

export function buildSkullOccluder(): THREE.Mesh {
  const g = new THREE.SphereGeometry(1, 28, 20)
  const pos = g.attributes.position as THREE.BufferAttribute
  // El corte se aplica en la esfera unitaria, antes de escalar.
  const cut = (SKULL.cutZ - SKULL.center.z) / SKULL.radius.z
  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) > cut) pos.setZ(i, cut)
  }
  pos.needsUpdate = true
  g.computeVertexNormals()

  const mesh = new THREE.Mesh(g, buildOccluderMaterial())
  mesh.scale.copy(SKULL.radius)
  mesh.position.copy(SKULL.center)
  mesh.renderOrder = -1
  return mesh
}

/** Material que no pinta color: sólo ocupa profundidad. */
export function buildOccluderMaterial(): THREE.Material {
  return new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true })
}
