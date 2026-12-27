import * as THREE from 'three'

/**
 * City wall masonry, built as two merged geometries for a whole circuit (brick and stone), after
 * the surviving Chinese brick-faced walls (Xi'an, Pingyao): a battered body whose faces lean in as
 * they rise, a projecting stone coping line under the walkway, a crenellated outer parapet
 * (垛牆) of square merlons, a low plain inner parapet (女牆), and the same treatment round the
 * wall towers (馬面) and corner platforms. The body is sunk below ground so slopes and banks never
 * show daylight under it, and darkens towards its foot (weathering, as a vertex colour).
 *
 * Units are the city's: `ek` scales every component, `h` is the wall height, `t` its thickness
 * at the top. Runs and towers are given in the city group's frame.
 */

export type WallRun = { mx: number; mz: number; len: number; rot: number; out: 1 | -1 }
/** A tower platform: a wall tower (馬面, sides 'front') stands out from the wall, whose outer face is at
 * `wallFace` (local, measured outward from the tower centre, usually negative); a corner platform ('all') is free. */
export type WallTower = { x: number; z: number; rot: number; w: number; d: number; top: number; out: 1 | -1; sides: 'front' | 'all'; wallFace?: number }

class Builder {
  pos: number[] = []
  nor: number[] = []
  uv: number[] = []
  col: number[] = []
  idx: number[] = []
  tile: number
  shade: (y: number) => number
  constructor(tile: number, shade: (y: number) => number) {
    this.tile = tile
    this.shade = shade
  }

  /** A planar quad a-b-c-d (counter-clockwise seen from the front); uv: u along a->b, v up. */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, horizontal = false) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize()
    const base = this.pos.length / 3
    const ab = a.distanceTo(b)
    // a horizontal face is tiled in its own frame (along a->b and across it), so the paving courses
    // follow the wall whatever its heading; projecting the absolute position keeps a run continuous
    const ux = (b.x - a.x) / (ab || 1)
    const uz = (b.z - a.z) / (ab || 1)
    for (const [p, i] of [
      [a, 0],
      [b, 1],
      [c, 2],
      [d, 3],
    ] as [THREE.Vector3, number][]) {
      this.pos.push(p.x, p.y, p.z)
      this.nor.push(n.x, n.y, n.z)
      if (horizontal) this.uv.push((p.x * ux + p.z * uz) / this.tile, (-p.x * uz + p.z * ux) / this.tile)
      else this.uv.push((i === 1 || i === 2 ? ab : 0) / this.tile, p.y / this.tile)
      const s = this.shade(p.y)
      this.col.push(s, s, s)
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  /** A box, transformed by m; `faces` filters which sides to emit (+x,-x,+y,-y,+z,-z). */
  box(m: THREE.Matrix4, sx: number, sy: number, sz: number, faces = 0b111111) {
    this.frustum(m, sx, sz, sx, sz, 0, sy, faces)
  }

  /**
   * A truncated pyramid in local space: bottom footprint (bw x bd) at y0, top (tw x td) at y1,
   * centred on the y axis; then transformed by m.
   */
  frustum(m: THREE.Matrix4, bw: number, bd: number, tw: number, td: number, y0: number, y1: number, faces = 0b111111, zShiftTop = 0, zShiftBot = 0) {
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(m)
    const B = (sx: number, sz: number) => v((sx * bw) / 2, y0, (sz * bd) / 2 + zShiftBot)
    const T = (sx: number, sz: number) => v((sx * tw) / 2, y1, (sz * td) / 2 + zShiftTop)
    if (faces & 0b100000) this.quad(B(1, 1), B(1, -1), T(1, -1), T(1, 1)) // +x
    if (faces & 0b010000) this.quad(B(-1, -1), B(-1, 1), T(-1, 1), T(-1, -1)) // -x
    if (faces & 0b001000) this.quad(T(-1, 1), T(1, 1), T(1, -1), T(-1, -1), true) // top
    if (faces & 0b000100) this.quad(B(-1, -1), B(1, -1), B(1, 1), B(-1, 1), true) // bottom
    if (faces & 0b000010) this.quad(B(-1, 1), B(1, 1), T(1, 1), T(-1, 1)) // +z
    if (faces & 0b000001) this.quad(B(1, -1), B(-1, -1), T(-1, -1), T(1, -1)) // -z
  }

  geometry() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

const UP = new THREE.Vector3(0, 1, 0)

function frame(x: number, z: number, rot: number, y = 0) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, rot), new THREE.Vector3(1, 1, 1))
}

/** Merlons and the parapet wall under them along a straight line in a local frame (x along). */
function parapet(br: Builder, m: THREE.Matrix4, len: number, z: number, y: number, ek: number, crenel: boolean) {
  const th = (crenel ? 0.11 : 0.08) * ek
  const ph = (crenel ? 0.16 : 0.1) * ek
  br.box(new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(0, y, z)), len, ph, th, 0b111011)
  if (!crenel) return
  const mw = 0.26 * ek // merlon
  const gap = 0.13 * ek // crenel
  const n = Math.max(1, Math.floor((len + gap) / (mw + gap)))
  const used = n * mw + (n - 1) * gap
  for (let k = 0; k < n; k++) {
    const x = -used / 2 + mw / 2 + k * (mw + gap)
    br.box(new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(x, y + ph, z)), mw, 0.13 * ek, th, 0b111011)
  }
}

export function buildCityWall(runs: WallRun[], towers: WallTower[], h: number, t: number, ek: number, tile: number) {
  const sink = 0.9 * ek
  // weathering: the foot of the wall darker and damper, the upper courses lighter
  const shade = (y: number) => 0.68 + 0.32 * THREE.MathUtils.smoothstep(y, -0.2 * ek, h * 0.75)
  const brick = new Builder(tile, shade)
  const stone = new Builder(tile * 0.6, () => 1)
  const batterOut = 0.13 * h // the outer face leans in by this much over the wall's height
  const batterIn = 0.05 * h
  const lean = (b: number) => (b * (h + sink)) / h // extra width at the sunk foot
  const coping = 0.035 * ek

  for (const r of runs) {
    const m = frame(r.mx, r.mz, r.rot)
    const o = r.out
    // body: battered on both faces; the cross-section is offset so the top stays centred on the line
    const bOut = lean(batterOut)
    const bIn = lean(batterIn)
    const tb = t + bOut + bIn
    const shiftBot = (o * (bOut - bIn)) / 2
    brick.frustum(m, r.len, tb, r.len, t, -sink, h - coping, 0b110011, 0, shiftBot)
    // coping: a thin stone band proud of both faces, then the walkway paving on top
    stone.box(new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(0, h - coping, 0)), r.len, coping, t + 0.06 * ek, 0b111111)
    // parapets: crenellated outside, plain and low inside
    parapet(brick, m, r.len, o * (t / 2 - 0.055 * ek), h, ek, true)
    parapet(brick, m, r.len, -o * (t / 2 - 0.04 * ek), h, ek, false)
  }

  for (const tw of towers) {
    const m = frame(tw.x, tw.z, tw.rot)
    const top = tw.top
    const bat = 0.13 * top
    const lb = (bat * (top + sink)) / top
    // the tower leans in on its outward sides; on a wall tower (馬面) the back is hidden in the wall
    const front = tw.sides === 'front'
    const bw = tw.w + 2 * lb
    const bd = tw.d + (front ? lb : 2 * lb)
    brick.frustum(m, bw, bd, tw.w, tw.d, -sink, top - coping, 0b110011, 0, front ? (tw.out * lb) / 2 : 0)
    stone.box(new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(0, top - coping, 0)), tw.w + 0.06 * ek, coping, tw.d + 0.06 * ek)
    // parapets round the outward sides (all four on a corner platform)
    const zf = tw.out * (tw.d / 2 - 0.055 * ek)
    parapet(brick, m, tw.w, zf, top, ek, true)
    // side parapets: on a wall tower only where it stands out of the wall
    const z0 = front ? (tw.wallFace ?? -tw.d / 2) : -tw.d / 2 + 0.11 * ek
    const z1 = tw.d / 2 - (front ? 0 : 0.11 * ek)
    for (const sx of [-1, 1]) {
      const side = new THREE.Matrix4().multiplyMatrices(m, frame(sx * (tw.w / 2 - 0.055 * ek), (tw.out * (z0 + z1)) / 2, Math.PI / 2))
      parapet(brick, side, z1 - z0, 0, top, ek, true)
    }
    if (!front) parapet(brick, m, tw.w, -zf, top, ek, true)
  }
  return { brick: brick.geometry(), stone: stone.geometry() }
}
