/**
 * Filtro "One Euro" (Casiez, Roussel, Vogel, 2012). El rastreo de cara vibra
 * unos pocos píxeles por cuadro; sin filtrar, los lentes tiemblan y delatan el
 * montaje. Este filtro corta ese ruido cuando la cabeza está quieta y deja
 * pasar el movimiento cuando es rápido, así que no añade retardo perceptible.
 */
class LowPass {
  private y: number | null = null

  filter(x: number, alpha: number): number {
    this.y = this.y === null ? x : alpha * x + (1 - alpha) * this.y
    return this.y
  }

  get value(): number | null {
    return this.y
  }

  reset() {
    this.y = null
  }
}

export class OneEuro {
  private x = new LowPass()
  private dx = new LowPass()
  private last: number | null = null

  constructor(
    /** Corte base: más bajo filtra más y tiembla menos, pero retrasa. */
    private minCutoff = 1.2,
    /** Cuánto se abre el filtro con la velocidad. */
    private beta = 0.02,
    private dCutoff = 1,
  ) {}

  filter(value: number, timestampMs: number): number {
    const dt = this.last === null ? 1 / 60 : Math.max((timestampMs - this.last) / 1000, 1e-4)
    this.last = timestampMs

    const prev = this.x.value
    const derivative = prev === null ? 0 : (value - prev) / dt
    const edx = this.dx.filter(derivative, alpha(this.dCutoff, dt))
    const cutoff = this.minCutoff + this.beta * Math.abs(edx)
    return this.x.filter(value, alpha(cutoff, dt))
  }

  reset() {
    this.x.reset()
    this.dx.reset()
    this.last = null
  }
}

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff)
  return 1 / (1 + tau / dt)
}

/** Un filtro por elemento, para suavizar una matriz 4x4 completa. */
export class MatrixSmoother {
  private filters = Array.from({ length: 16 }, () => new OneEuro())

  smooth(matrix: number[], timestampMs: number): number[] {
    for (let i = 0; i < 16; i++) matrix[i] = this.filters[i].filter(matrix[i], timestampMs)
    return matrix
  }

  reset() {
    for (const f of this.filters) f.reset()
  }
}
