import * as THREE from 'three'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/**
 * Iluminación por imagen (IBL) para el visor 3D y el probador. Misma receta
 * que el visor web de Meshy: un HDRI real como única fuente principal de luz
 * (ellos usan un cielo de atardecer de Poly Haven; aquí un estudio de producto
 * con softboxes, también de Poly Haven y CC0, porque el cielo naranja teñía de
 * marrón los marcos negros). Un HDRI da al acetato y al metal reflejos con
 * forma, y en los cristales espejados se reflejan las luces del estudio: por
 * eso los modelos "se ven reales" y una sala gris (RoomEnvironment) los deja
 * planos.
 */
export const HDRI_URL = '/models/hdri/studio_small_09_1k.hdr'

/** Entorno de sala inmediato (sin descarga), para mostrar algo mientras llega el HDRI. */
export function roomEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  return tex
}

/** HDRI prefiltrado (PMREM) listo para `scene.environment`. Falla → null (queda la sala). */
export async function loadHdriEnvironment(renderer: THREE.WebGLRenderer): Promise<THREE.Texture | null> {
  try {
    const hdr = await new RGBELoader().setDataType(THREE.HalfFloatType).loadAsync(HDRI_URL)
    const pmrem = new THREE.PMREMGenerator(renderer)
    const tex = pmrem.fromEquirectangular(hdr).texture
    hdr.dispose()
    pmrem.dispose()
    return tex
  } catch {
    return null
  }
}

/**
 * Estudio fotográfico para los cristales espejados: cúpula clara que baja a
 * gris hacia el piso y dos softboxes alargados de borde difuso. Se calcula por
 * píxel (shader), no por vértice: así el degradado que se ve en el espejo es
 * continuo, sin quiebres ni bandas, y las franjas de luz se desvanecen como en
 * una foto de producto. Valores en luz lineal (HDR): los softboxes pasan de 1.
 */
export function mirrorStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const escena = new THREE.Scene()
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      // Softbox rectangular de esquinas suaves, centrado en la dirección c.
      float softbox(vec3 d, vec3 c, vec2 medio, float suave) {
        if (dot(d, c) <= 0.0) return 0.0;
        vec3 der = normalize(cross(vec3(0.0, 1.0, 0.0), c));
        vec3 arr = normalize(cross(c, der));
        vec2 p = vec2(dot(d, der), dot(d, arr)) / dot(d, c);
        vec2 q = abs(p) - medio + suave;
        float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - suave;
        return 1.0 - smoothstep(-suave, suave, dist);
      }
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 arriba = vec3(1.1, 1.1, 1.16);
        vec3 horizonte = vec3(0.66, 0.68, 0.74);
        vec3 piso = vec3(0.26, 0.26, 0.29);
        vec3 color = y >= 0.0
          ? mix(horizonte, arriba, smoothstep(0.0, 0.85, y))
          : mix(horizonte, piso, smoothstep(0.0, 0.45, -y));
        color += vec3(3.6) * softbox(d, normalize(vec3(-0.45, 0.72, 0.55)), vec2(0.62, 0.11), 0.07);
        color += vec3(2.6) * softbox(d, normalize(vec3(0.82, 0.25, 0.5)), vec2(0.09, 0.5), 0.06);
        color += vec3(0.9) * softbox(d, normalize(vec3(0.0, -0.15, -1.0)), vec2(0.8, 0.25), 0.25);
        gl_FragColor = vec4(color, 1.0);
      }`,
  })
  const cupula = new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), material)
  escena.add(cupula)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const tex = pmrem.fromScene(escena, 0, 0.1, 100, { size: 512 }).texture
  pmrem.dispose()
  cupula.geometry.dispose()
  material.dispose()
  return tex
}
