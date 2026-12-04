// Sin three.js a propósito: la página del probador lo importa al cargar y
// la escena 3D (pesada) llega recién al encender la cámara.

/**
 * Ajustes del calce, en unidades de la cara canónica de MediaPipe (la cabeza
 * mide ~14 de ancho). Son estables entre cámaras porque alignHead corrige antes
 * la escala de la cabeza contra los ojos medidos.
 */
export type FitSettings = {
  /** Ancho de los lentes. */
  width: number
  /** Alto respecto a la línea de los ojos. Positivo sube. */
  offsetY: number
  /** Separación de la cara. Positivo aleja. */
  offsetZ: number
  /** Inclinación en grados, para apoyar las patillas. */
  tiltDeg: number
}

// width: unos lentes de sol cubren de sien a sien. En la cara canónica esa
// distancia es 15,48 (landmarks 127 y 356), así que 14,8 deja el frente casi
// al ancho de la cabeza, que es como se ven puestos de verdad.
// offsetZ sale de la distancia real del ojo a la lente (~13 mm; la cara
// canónica mide ~1 unidad por centímetro). Ponerlos más adelante los corre
// hacia un lado en cuanto la cabeza gira.
export const DEFAULT_FIT: FitSettings = { width: 14.8, offsetY: 0.2, offsetZ: 1.3, tiltDeg: 6 }
