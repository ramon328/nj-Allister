/**
 * Por qué no encendió la cámara del probador y qué hacer, dicho para el
 * cliente. Liviano a propósito (sin dependencias): se usa en la pantalla
 * antes de cargar el motor.
 */

export type MotivoCamara = 'app' | 'permiso' | 'ocupada' | 'sin_camara' | 'sin_respuesta' | 'otro'
export type ErrorDeCamara = { motivo: MotivoCamara; mensaje: string; abrirFuera: string | null }

/** Nombre del error cuando la cámara no contesta a tiempo (no es un DOMException). */
export const SIN_RESPUESTA = 'Timeout'

/**
 * App dentro de la que se abrió la tienda, si es una. Los navegadores
 * internos de Instagram, Facebook o TikTok —de donde llegan los anuncios—
 * suelen negar la cámara sin siquiera preguntar.
 */
export function navegadorInterno(ua: string): string | null {
  if (/Instagram/i.test(ua)) return 'Instagram'
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'Facebook'
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return 'TikTok'
  if (/\bLine\//i.test(ua)) return 'LINE'
  return null
}

export function plataforma(ua: string): 'ios' | 'android' | 'otro' {
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  return 'otro'
}

export function errorDeCamara(nombre: string | undefined, ua: string): ErrorDeCamara {
  const app = navegadorInterno(ua)
  const so = plataforma(ua)
  if (app) {
    // En Android hay botón para abrir Chrome directo; en iPhone, para copiar el enlace.
    const salida = so === 'android' ? 'toca «Abrir en Chrome»' : `copia el enlace y pégalo en ${so === 'ios' ? 'Safari' : 'tu navegador'}`
    return {
      motivo: 'app',
      abrirFuera: app,
      mensaje: `El navegador de ${app} no deja usar la cámara. Toca los tres puntos (···) de arriba y elige «Abrir en el navegador», o ${salida}.`,
    }
  }
  switch (nombre) {
    case 'NotAllowedError':
    case 'SecurityError':
      return {
        motivo: 'permiso',
        abrirFuera: null,
        mensaje:
          so === 'ios'
            ? 'Safari no tiene permiso para usar la cámara. Toca «aA» en la barra de direcciones › Configuración del sitio web › Cámara › Permitir, y vuelve a intentar.'
            : so === 'android'
              ? 'El navegador no tiene permiso para usar la cámara. Toca el ícono a la izquierda de la dirección › Permisos › Cámara › Permitir, y vuelve a intentar.'
              : 'No nos diste permiso para usar la cámara. Habilítalo en el candado de la barra de direcciones y vuelve a intentar.',
      }
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return { motivo: 'ocupada', abrirFuera: null, mensaje: 'Otra app está usando la cámara (videollamada, Instagram, la cámara del teléfono…). Ciérrala y vuelve a intentar.' }
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return { motivo: 'sin_camara', abrirFuera: null, mensaje: 'No encontramos una cámara en este equipo.' }
    case SIN_RESPUESTA:
      return {
        motivo: 'sin_respuesta',
        abrirFuera: null,
        mensaje: 'La cámara no respondió. Si apareció un aviso pidiendo permiso, acéptalo y vuelve a intentar; si no, recarga la página.',
      }
    default:
      return { motivo: 'otro', abrirFuera: null, mensaje: 'No pudimos encender la cámara. Recarga la página y vuelve a intentar; si sigue igual, prueba con otro navegador.' }
  }
}
