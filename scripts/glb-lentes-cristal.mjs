// Convierte la lente de un GLB generado por IA (una sola malla opaca) en cristal.
// Clasificación GEOMÉTRICA (el color falla con marcos negros): la lente es una
// superficie grande, plana y que mira al frente; el marco es curvo y delgado.
//  1. frente = extremo en Z con más caras que miran hacia adelante;
//  2. candidatas = caras del 45 % delantero con normal casi paralela a Z;
//  3. se unen candidatas vecinas con normales casi iguales (superficie continua)
//     y se quedan las componentes grandes y "llenas" (disco, no anillo);
//  4. el borde de la lente se limpia (cierre/apertura morfológica sobre la
//     adyacencia de caras: sin picos ni agujeros) y la lente pasa a un buffer
//     propio, se alisa (Laplaciano con el borde fijo) y recibe normales suaves:
//     sin eso el cristal hereda el rizado del escaneo y se ve facetado;
//  5. la lente pasa a un material de vidrio tintado (tinte = color medio de su
//     textura, o gris humo si es casi negro); con --espejo es cristal espejado
//     (metálico, casi sin rugosidad). El marco conserva su textura.
// Uso: node scripts/glb-lentes-cristal.mjs entrada.glb salida.glb [--tinte r,g,b] [--alpha 0.8] [--espejo]
//      [--marco-plastico] (marco sin metal: la textura MR de la IA suele dar gris metálico)
//      [--suavizar N]     (N pasadas de alisado Laplaciano al marco: quita el rizado del escaneo)
//      [--tinte-marco r,g,b] (multiplica el albedo del marco: dorado 1,0.8,0.48)
//      [--median N]       (mediana NxN sobre el albedo del marco: quita motas)
import { prune, dedup } from '@gltf-transform/functions'
import sharp from 'sharp'
import { crearIO } from './lib/glb-meshopt.mjs'

const [input, output, ...rest] = process.argv.slice(2)
if (!input || !output) { console.error('uso: entrada.glb salida.glb [--tinte r,g,b] [--alpha 0.8]'); process.exit(1) }
const opt = { tinte: null, alpha: null, espejo: false, marcoPlastico: false, suavizar: 0, tinteMarco: null, median: 0 }
for (let i = 0; i < rest.length; i++) { if (rest[i] === '--tinte') opt.tinte = rest[++i].split(',').map(Number); else if (rest[i] === '--alpha') opt.alpha = Number(rest[++i]); else if (rest[i] === '--espejo') opt.espejo = true; else if (rest[i] === '--marco-plastico') opt.marcoPlastico = true; else if (rest[i] === '--suavizar') opt.suavizar = Number(rest[++i]); else if (rest[i] === '--tinte-marco') opt.tinteMarco = rest[++i].split(',').map(Number); else if (rest[i] === '--median') opt.median = Number(rest[++i]) }
if (opt.alpha == null) opt.alpha = opt.espejo ? 0.96 : 0.8

// Lee también los .glb ya comprimidos con meshopt (los de producción).
const io = crearIO()
const doc = await io.read(input)

class UF { constructor(n) { this.p = new Int32Array(n); for (let i = 0; i < n; i++) this.p[i] = i } f(x) { while (this.p[x] !== x) { this.p[x] = this.p[this.p[x]]; x = this.p[x] } return x } u(a, b) { a = this.f(a); b = this.f(b); if (a !== b) this.p[a] = b } }

let lensTris = 0, frameTris = 0
for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of [...mesh.listPrimitives()]) {
    const mat = prim.getMaterial(); const pos = prim.getAttribute('POSITION'); const idx = prim.getIndices()
    if (!mat || !pos || !idx) continue
    const ia = idx.getArray(); const n = ia.length / 3
    const P = new Float32Array(pos.getCount() * 3); const tmp = []
    for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, tmp); P[i * 3] = tmp[0]; P[i * 3 + 1] = tmp[1]; P[i * 3 + 2] = tmp[2] }
    let zmin = Infinity, zmax = -Infinity, xmin = Infinity, xmax = -Infinity
    for (let i = 0; i < pos.getCount(); i++) { const z = P[i * 3 + 2], x = P[i * 3]; if (z < zmin) zmin = z; if (z > zmax) zmax = z; if (x < xmin) xmin = x; if (x > xmax) xmax = x }
    const depth = zmax - zmin, width = xmax - xmin

    // normales y centroides por cara
    const N = new Float32Array(n * 3), C = new Float32Array(n * 3), A2 = new Float32Array(n)
    for (let t = 0; t < n; t++) {
      const a = ia[t * 3] * 3, b = ia[t * 3 + 1] * 3, c = ia[t * 3 + 2] * 3
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2]
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l
      N[t * 3] = nx; N[t * 3 + 1] = ny; N[t * 3 + 2] = nz
      C[t * 3] = (P[a] + P[b] + P[c]) / 3; C[t * 3 + 1] = (P[a + 1] + P[b + 1] + P[c + 1]) / 3; C[t * 3 + 2] = (P[a + 2] + P[b + 2] + P[c + 2]) / 3
      A2[t] = Math.abs(ux * vy - uy * vx) / 2 // área proyectada en XY
    }
    // 1) frente: extremo en Z con más caras que miran hacia adelante
    let hi = 0, lo = 0
    for (let t = 0; t < n; t++) { if (Math.abs(N[t * 3 + 2]) < 0.7) continue; const z = C[t * 3 + 2]; if (z > zmin + depth * 0.6) hi++; else if (z < zmin + depth * 0.4) lo++ }
    const frontIsMax = hi >= lo
    const inFront = (z) => (frontIsMax ? z > zmax - depth * 0.45 : z < zmin + depth * 0.45)
    // 2) candidatas
    const cand = new Uint8Array(n); let nc = 0
    for (let t = 0; t < n; t++) if (inFront(C[t * 3 + 2]) && Math.abs(N[t * 3 + 2]) > 0.55) { cand[t] = 1; nc++ }
    // 3) componentes de superficie continua (aristas compartidas + normales parecidas).
    //    Los escaneos traen vértices duplicados en las costuras de UV: se sueldan por posición.
    const q = Math.max(width, depth) / 4000
    const canon = new Map(); const cid = new Int32Array(pos.getCount())
    for (let i = 0; i < pos.getCount(); i++) { const k = `${Math.round(P[i * 3] / q)},${Math.round(P[i * 3 + 1] / q)},${Math.round(P[i * 3 + 2] / q)}`; let id = canon.get(k); if (id === undefined) { id = canon.size; canon.set(k, id) } cid[i] = id }
    const edge = new Map(); const uf = new UF(n); const COS = Math.cos((14 * Math.PI) / 180)
    const key = (u, v) => (u < v ? u * 4294967296 + v : v * 4294967296 + u)
    for (let t = 0; t < n; t++) {
      if (!cand[t]) continue
      for (let e = 0; e < 3; e++) {
        const k = key(cid[ia[t * 3 + e]], cid[ia[t * 3 + ((e + 1) % 3)]])
        const o = edge.get(k)
        if (o === undefined) { edge.set(k, t); continue }
        const d = N[t * 3] * N[o * 3] + N[t * 3 + 1] * N[o * 3 + 1] + N[t * 3 + 2] * N[o * 3 + 2]
        if (d > COS) uf.u(t, o)
      }
    }
    const comp = new Map()
    for (let t = 0; t < n; t++) if (cand[t]) { const r = uf.f(t); let c = comp.get(r); if (!c) { c = { tris: [], area: 0, xmin: Infinity, xmax: -Infinity, ymin: Infinity, ymax: -Infinity }; comp.set(r, c) } c.tris.push(t); c.area += A2[t]; const x = C[t * 3], y = C[t * 3 + 1]; if (x < c.xmin) c.xmin = x; if (x > c.xmax) c.xmax = x; if (y < c.ymin) c.ymin = y; if (y > c.ymax) c.ymax = y }
    const comps = [...comp.values()].sort((a, b) => b.area - a.area)
    const lensSet = new Uint8Array(n)
    const total = comps.reduce((s, c) => s + c.area, 0)
    for (const c of comps) {
      const bw = c.xmax - c.xmin, bh = c.ymax - c.ymin
      if (c.area < total * 0.04) break                       // ruido
      if (bw > width * 0.62) continue                        // cruza de lado a lado: es el frente del marco / puente
      const fill = c.area / Math.max(bw * bh, 1e-9)
      if (fill < 0.45) continue                               // anillo (rim), no disco
      for (const t of c.tris) lensSet[t] = 1
    }
    // 4) relleno por casco convexo: el clasificador deja agujeros donde el escaneo
    //    ondula y captura también el dorso del sólido de la lente. Por cada lente
    //    aceptada se toma su casco convexo en XY (la lente es convexa): toda cara
    //    frontal dentro del casco (con margen, para no comer el borde interior del
    //    marco) es cristal; las caras traseras dentro del casco se ELIMINAN, así
    //    el cristal es una sola lámina y detrás se ve la cara y el marco.
    const hullOf = (raw) => { const qh = width / 800; const seen = new Set(); const pts = []; for (const p of raw) { const x = Math.round(p[0] / qh) * qh, y = Math.round(p[1] / qh) * qh; const k = x + ',' + y; if (!seen.has(k)) { seen.add(k); pts.push([x, y]) } } pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], up = []; for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p) } for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p) } lo.pop(); up.pop(); return lo.concat(up) }
    const inside = (hull, x, y, margin) => { for (let i = 0; i < hull.length; i++) { const a = hull[i], b = hull[(i + 1) % hull.length]; const ex = b[0] - a[0], ey = b[1] - a[1]; const l = Math.hypot(ex, ey) || 1; const d = (ex * (y - a[1]) - ey * (x - a[0])) / l; if (d < margin) return false } return true }
    const margin = 0
    const clean = new Uint8Array(n), drop = new Uint8Array(n)
    const fwd = frontIsMax ? 1 : -1
    for (const c of comps) {
      if (!c.tris.some((t) => lensSet[t])) continue
      const pts = []; let zc = 0
      for (const t of c.tris) { for (let e = 0; e < 3; e++) { const v = ia[t * 3 + e] * 3; pts.push([P[v], P[v + 1]]) } zc += C[t * 3 + 2] }
      zc /= c.tris.length
      const hull = hullOf(pts)
      for (let t = 0; t < n; t++) {
        if (!inFront(C[t * 3 + 2]) || Math.abs(C[t * 3 + 2] - zc) > width * 0.12) continue
        const nz = N[t * 3 + 2] * fwd
        if (Math.abs(nz) < 0.3) continue                              // borde interior del marco (mira hacia el centro)
        if (!inside(hull, C[t * 3], C[t * 3 + 1], margin)) continue
        if (nz > 0) clean[t] = 1; else drop[t] = 1
      }
    }
    // solo componentes de lente con cuerpo (≥ 60 caras)
    const adjE = new Map()
    for (let t = 0; t < n; t++) if (clean[t]) for (let e = 0; e < 3; e++) { const k = key(cid[ia[t * 3 + e]], cid[ia[t * 3 + ((e + 1) % 3)]]); let l = adjE.get(k); if (!l) { l = []; adjE.set(k, l) } l.push(t) }
    const adj = new Map(); for (const l of adjE.values()) for (const a of l) for (const b of l) if (a !== b) { let s = adj.get(a); if (!s) { s = []; adj.set(a, s) } s.push(b) }
    { const seen = new Uint8Array(n); for (let t = 0; t < n; t++) { if (!clean[t] || seen[t]) continue; const comp = [t]; seen[t] = 1; for (let i = 0; i < comp.length; i++) for (const o of adj.get(comp[i]) ?? []) if (clean[o] && !seen[o]) { seen[o] = 1; comp.push(o) } if (comp.length < 60) for (const x of comp) clean[x] = 0 } }
    let dropped = 0
    const lens = [], frame = []
    for (let t = 0; t < n; t++) { if (clean[t]) lens.push(ia[t * 3], ia[t * 3 + 1], ia[t * 3 + 2]); else if (drop[t]) dropped++; else frame.push(ia[t * 3], ia[t * 3 + 1], ia[t * 3 + 2]) }
    lensTris += lens.length / 3; frameTris += frame.length / 3
    console.log(`frente en ${frontIsMax ? '+Z' : '-Z'} · candidatas ${nc} · componentes ${comps.length} · lente ${lens.length / 3} / marco ${frame.length / 3} / dorso eliminado ${dropped}`)
    if (lens.length / 3 < 50) { console.log('  lente no detectada: se deja opaco'); continue }

    // 5) tinte desde la textura (color medio de la lente), gris humo si es casi negro
    let tinte = opt.tinte
    if (!tinte) {
      tinte = opt.espejo ? [0.32, 0.40, 0.50] : [0.12, 0.13, 0.14]
      const tex = mat.getBaseColorTexture(); const uv = prim.getAttribute('TEXCOORD_0')
      if (tex && uv) {
        const { data, info } = await sharp(Buffer.from(tex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        const W = info.width, H = info.height; const px = []
        for (let i = 0; i < lens.length; i += 3) { const u = uv.getElement(lens[i], []); const x = Math.min(W - 1, Math.floor(((u[0] % 1) + 1) % 1 * W)), y = Math.min(H - 1, Math.floor(((u[1] % 1) + 1) % 1 * H)); const o = (y * W + x) * 4; px.push([data[o] / 255, data[o + 1] / 255, data[o + 2] / 255]) }
        // La textura de la lente trae reflejos claros de la foto: para el ahumado
        // manda el 40 % más oscuro (el color real del cristal); para el espejo, la
        // mitad más saturada (el color del reflejo, no el blanco del brillo).
        if (px.length) {
          const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
          const sat = (c) => Math.max(...c) - Math.min(...c)
          const sel = opt.espejo ? px.sort((a, b) => sat(b) - sat(a)).slice(0, Math.max(1, Math.floor(px.length * 0.5))) : px.sort((a, b) => lum(a) - lum(b)).slice(0, Math.max(1, Math.floor(px.length * 0.4)))
          const m = [0, 1, 2].map((j) => sel.reduce((s, c) => s + c[j], 0) / sel.length)
          const v = Math.max(...m)
          if (v >= 0.08) tinte = opt.espejo ? m.map((x) => (x / v) * 0.5) : m.map((x) => Math.min(1, x * 0.9 + 0.01))
        }
        // espejo: el color base ES el color del reflejo (metal), así que se conserva
        // el matiz de la textura pero a media intensidad: azul/naranja profundo, no blanco.
      }
    }

    // 6) la lente en su propio buffer: vértices soldados, alisado Laplaciano con
    //    el borde fijo (sigue pegada al marco) y normales suaves por área.
    const lid = new Map(); const lpos = []; const lidx = []
    for (const v of lens) { const c = cid[v]; let id = lid.get(c); if (id === undefined) { id = lid.size; lid.set(c, id); lpos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]) } lidx.push(id) }
    const nv = lid.size; const nb = Array.from({ length: nv }, () => new Set()); const ecount = new Map()
    for (let t = 0; t < lidx.length; t += 3) for (let e = 0; e < 3; e++) { const a = lidx[t + e], b = lidx[t + ((e + 1) % 3)]; nb[a].add(b); nb[b].add(a); const k = key(a, b); ecount.set(k, (ecount.get(k) ?? 0) + 1) }
    const border = new Uint8Array(nv)
    for (const [k, c] of ecount) if (c === 1) { const a = Math.floor(k / 4294967296), b = k % 4294967296; border[a] = 1; border[b] = 1 }
    const LP = new Float32Array(lpos)
    for (let it = 0; it < 12; it++) {
      const nxt = new Float32Array(LP)
      for (let v = 0; v < nv; v++) { if (border[v] || nb[v].size === 0) continue; let x = 0, y = 0, z = 0; for (const o of nb[v]) { x += LP[o * 3]; y += LP[o * 3 + 1]; z += LP[o * 3 + 2] } const m = nb[v].size; nxt[v * 3] = LP[v * 3] + 0.5 * (x / m - LP[v * 3]); nxt[v * 3 + 1] = LP[v * 3 + 1] + 0.5 * (y / m - LP[v * 3 + 1]); nxt[v * 3 + 2] = LP[v * 3 + 2] + 0.5 * (z / m - LP[v * 3 + 2]) }
      LP.set(nxt)
    }
    const LN = new Float32Array(nv * 3)
    for (let t = 0; t < lidx.length; t += 3) {
      const a = lidx[t] * 3, b = lidx[t + 1] * 3, c = lidx[t + 2] * 3
      const ux = LP[b] - LP[a], uy = LP[b + 1] - LP[a + 1], uz = LP[b + 2] - LP[a + 2], vx = LP[c] - LP[a], vy = LP[c + 1] - LP[a + 1], vz = LP[c + 2] - LP[a + 2]
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx // ponderada por área
      for (const i of [a, b, c]) { LN[i] += nx; LN[i + 1] += ny; LN[i + 2] += nz }
    }
    for (let v = 0; v < nv; v++) { const l = Math.hypot(LN[v * 3], LN[v * 3 + 1], LN[v * 3 + 2]) || 1; LN[v * 3] /= l; LN[v * 3 + 1] /= l; LN[v * 3 + 2] /= l }
    const buf = idx.getBuffer()
    const mk = (arr) => doc.createAccessor().setType('SCALAR').setArray(idx.getComponentType() === 5123 ? new Uint16Array(arr) : new Uint32Array(arr)).setBuffer(buf)
    const lensPrim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(LP).setBuffer(buf))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(LN).setBuffer(buf))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(nv > 65535 ? new Uint32Array(lidx) : new Uint16Array(lidx)).setBuffer(buf))
    prim.setIndices(mk(frame))
    mesh.addPrimitive(lensPrim)
    const glass = doc.createMaterial('lente-cristal')
      .setBaseColorFactor([tinte[0], tinte[1], tinte[2], opt.alpha]).setAlphaMode('BLEND').setDoubleSided(true)
      .setMetallicFactor(opt.espejo ? 1 : 0).setRoughnessFactor(opt.espejo ? 0.05 : 0.18)
    lensPrim.setMaterial(glass)
    // Marco: la textura metallic-roughness de la IA es ruido (manchas de metal y
    // brillo por píxel): fuera, y valores fijos por tipo. Sin normal map: el del
    // escaneo llena el marco de arrugas.
    const marco = mat.clone().setName('marco').setMetallicRoughnessTexture(null).setNormalTexture(null)
    if (opt.marcoPlastico) marco.setRoughnessFactor(0.42).setMetallicFactor(0)
    else marco.setRoughnessFactor(0.3).setMetallicFactor(0.9)
    if (opt.tinteMarco) marco.setBaseColorFactor([opt.tinteMarco[0], opt.tinteMarco[1], opt.tinteMarco[2], 1])
    // Filtro de mediana sobre el albedo: quita las motas que hornea la IA (puntos
    // claros en patillas negras) sin difuminar los bordes de color.
    if (opt.median > 0) {
      const t = marco.getBaseColorTexture()
      if (t) { const img = await sharp(Buffer.from(t.getImage())).median(opt.median).webp({ quality: 90 }).toBuffer(); t.setImage(new Uint8Array(img)).setMimeType('image/webp') }
    }
    prim.setMaterial(marco)

    // 7) alisado del marco: el escaneo de IA llega rizado (patillas como papel
    //    arrugado). Laplaciano suave sobre vértices soldados, escribiendo la misma
    //    posición en todos los duplicados (costuras UV) y normales recalculadas.
    if (opt.suavizar > 0) {
      const nv2 = canon.size; const rep = new Int32Array(nv2).fill(-1)
      for (let i = 0; i < pos.getCount(); i++) if (rep[cid[i]] < 0) rep[cid[i]] = i
      const nbF = Array.from({ length: nv2 }, () => new Set())
      for (let t = 0; t < frame.length; t += 3) for (let e = 0; e < 3; e++) { const a = cid[frame[t + e]], b = cid[frame[t + ((e + 1) % 3)]]; nbF[a].add(b); nbF[b].add(a) }
      // los vértices que también toca la lente se dejan quietos (borde del cristal)
      const fijo = new Uint8Array(nv2); for (const v of lens) fijo[cid[v]] = 1
      const Q = new Float32Array(nv2 * 3); for (let v = 0; v < nv2; v++) { const i = rep[v] * 3; Q[v * 3] = P[i]; Q[v * 3 + 1] = P[i + 1]; Q[v * 3 + 2] = P[i + 2] }
      // Taubin λ|μ: un paso de suavizado (λ) y uno de "inflado" (μ<0) por
      // iteración; quita el rizado sin encoger el marco como el Laplaciano puro.
      const paso = (k) => {
        const nxt = new Float32Array(Q)
        for (let v = 0; v < nv2; v++) { if (fijo[v] || nbF[v].size < 3) continue; let x = 0, y = 0, z = 0; for (const o of nbF[v]) { x += Q[o * 3]; y += Q[o * 3 + 1]; z += Q[o * 3 + 2] } const m = nbF[v].size; nxt[v * 3] = Q[v * 3] + k * (x / m - Q[v * 3]); nxt[v * 3 + 1] = Q[v * 3 + 1] + k * (y / m - Q[v * 3 + 1]); nxt[v * 3 + 2] = Q[v * 3 + 2] + k * (z / m - Q[v * 3 + 2]) }
        Q.set(nxt)
      }
      for (let it = 0; it < opt.suavizar; it++) { paso(0.5); paso(-0.53) }
      const NF = new Float32Array(nv2 * 3)
      for (let t = 0; t < frame.length; t += 3) {
        const a = cid[frame[t]] * 3, b = cid[frame[t + 1]] * 3, c = cid[frame[t + 2]] * 3
        const ux = Q[b] - Q[a], uy = Q[b + 1] - Q[a + 1], uz = Q[b + 2] - Q[a + 2], vx = Q[c] - Q[a], vy = Q[c + 1] - Q[a + 1], vz = Q[c + 2] - Q[a + 2]
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
        for (const i of [a, b, c]) { NF[i] += nx; NF[i + 1] += ny; NF[i + 2] += nz }
      }
      const nrm = prim.getAttribute('NORMAL')
      const P2 = new Float32Array(pos.getCount() * 3), N2 = new Float32Array(pos.getCount() * 3)
      for (let i = 0; i < pos.getCount(); i++) { const v = cid[i]; P2[i * 3] = Q[v * 3]; P2[i * 3 + 1] = Q[v * 3 + 1]; P2[i * 3 + 2] = Q[v * 3 + 2]; const l = Math.hypot(NF[v * 3], NF[v * 3 + 1], NF[v * 3 + 2]) || 1; N2[i * 3] = NF[v * 3] / l; N2[i * 3 + 1] = NF[v * 3 + 1] / l; N2[i * 3 + 2] = NF[v * 3 + 2] / l }
      prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(P2).setBuffer(buf))
      if (nrm) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(N2).setBuffer(buf))
      console.log(`  marco alisado (${opt.suavizar} pasadas${opt.marcoPlastico ? ', plástico' : ''})`)
    }
    console.log(`  tinte ${tinte.map((x) => x.toFixed(2)).join(',')} alpha ${opt.alpha}${opt.espejo ? ' espejo' : ''} · lente ${nv} vértices, ${border.reduce((a, b) => a + b, 0)} en el borde`)
  }
}
await doc.transform(dedup(), prune())
await io.write(output, doc)
console.log('ok', output, `(lente ${lensTris} / marco ${frameTris} triángulos)`)
