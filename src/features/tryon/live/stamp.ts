import { formatCLP } from '@/lib/format'

/** Ficha del lente que se marca sobre la foto: lo mismo que se ve en pantalla. */
export type Stamp = { name: string; color: string | null; price: number | null }

/** Tipografías del sitio, leídas del DOM: en el lienzo hay que nombrarlas a mano. */
export type StampFonts = { display: string; body: string; logo: string }

/**
 * Escribe la ficha abajo en la foto, como el rótulo de una campaña: marca,
 * nombre del modelo, color y precio. Se dibuja sobre el lienzo ya compuesto
 * (cuadro + lentes), así la foto que se descarga o se comparte lleva el precio
 * puesto y sirve para decidir o mandársela a alguien.
 */
export function drawStamp(ctx: CanvasRenderingContext2D, w: number, h: number, stamp: Stamp, fonts: StampFonts) {
  const u = Math.min(w, h)
  const pad = u * 0.07

  // Velo oscuro: sin él el texto blanco se pierde sobre una pared clara.
  const veil = u * 0.45
  const grad = ctx.createLinearGradient(0, h - veil, 0, h)
  grad.addColorStop(0, 'rgba(0,0,0,0)')
  grad.addColorStop(1, 'rgba(0,0,0,0.62)')
  ctx.save()
  ctx.fillStyle = grad
  ctx.fillRect(0, h - veil, w, veil)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#ffffff'
  ctx.shadowColor = 'rgba(0,0,0,0.5)'
  ctx.shadowBlur = u * 0.02

  // De abajo hacia arriba: color y precio, nombre, marca.
  let y = h - pad
  const detail = [stamp.color, stamp.price != null ? formatCLP(stamp.price) : null].filter(Boolean).join('   ')
  if (detail) {
    ctx.font = `italic ${Math.round(u * 0.048)}px ${fonts.body}`
    ctx.fillText(detail, w / 2, y)
    y -= u * 0.075
  }

  ctx.font = `700 ${Math.round(u * 0.088)}px ${fonts.display}`
  ctx.fillText(stamp.name, w / 2, y)
  y -= u * 0.098

  // El wordmark va espaciado como en el sitio; si el navegador no soporta
  // letterSpacing en el lienzo, sale junto pero legible igual.
  ctx.font = `${Math.round(u * 0.026)}px ${fonts.logo}`
  ctx.letterSpacing = `${(u * 0.026 * 0.24).toFixed(2)}px`
  ctx.fillText('ALLISTER EYEWEAR', w / 2, y)
  ctx.restore()
}

/**
 * next/font inventa el nombre de cada familia al compilar, así que no se puede
 * escribir a mano en el lienzo: se copia el que ya resolvió el navegador en el
 * rótulo que se ve en pantalla (`data-font` marca cuál es cuál).
 */
export function readStampFonts(root: HTMLElement | null): StampFonts {
  const fallback: StampFonts = { display: 'sans-serif', body: 'sans-serif', logo: 'sans-serif' }
  if (!root) return fallback
  const family = (kind: keyof StampFonts) => {
    const el = root.querySelector<HTMLElement>(`[data-font="${kind}"]`)
    return el ? getComputedStyle(el).fontFamily || fallback[kind] : fallback[kind]
  }
  return { display: family('display'), body: family('body'), logo: family('logo') }
}
