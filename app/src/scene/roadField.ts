import * as THREE from 'three'

/**
 * The road field: for every spot on the map, the direction of the nearest country road and the distance
 * to it. The terrain shader lays its farm plots out from it, so field strips run along the roads and
 * start just beyond a verge, as fields do, instead of on a grid the roads cut across.
 *
 * A square texture over the whole map (x and z from -half to +half; row 0 = north, -z). Each texel:
 *   R, G = cos 2a, sin 2a of the road's heading a (doubled, so a road and its reverse agree), as 0..1
 *   B    = distance to the road / MAX_DIST (clamped)
 * Filled once the roads are known (Vegetation), by a two-pass sweep that carries each texel's nearest
 * road point from its neighbours (a chamfer distance transform) - a few milliseconds.
 */
export const ROAD_FIELD_SIZE = 512
export const ROAD_FIELD_MAX = 24

const field = {
  tex: null as THREE.DataTexture | null,
  half: { value: 1 },
}

export function roadField() {
  if (!field.tex) {
    const data = new Uint8Array(ROAD_FIELD_SIZE * ROAD_FIELD_SIZE * 4)
    for (let i = 0; i < data.length; i += 4) [data[i], data[i + 1], data[i + 2], data[i + 3]] = [255, 128, 255, 255]
    field.tex = new THREE.DataTexture(data, ROAD_FIELD_SIZE, ROAD_FIELD_SIZE, THREE.RGBAFormat)
    field.tex.magFilter = THREE.LinearFilter
    field.tex.minFilter = THREE.LinearFilter
    field.tex.needsUpdate = true
  }
  return { tex: field.tex, half: field.half }
}

type P = [number, number]

/** Rebuild the field from road polylines (map units). */
export function fillRoadField(roads: P[][], half: number) {
  const { tex } = roadField()
  field.half.value = half
  const N = ROAD_FIELD_SIZE
  const cell = (2 * half) / N
  // seeds: every road segment, sampled finely, writes its point and heading into the cells it crosses
  const px = new Float32Array(N * N).fill(NaN)
  const pz = new Float32Array(N * N)
  const ang = new Float32Array(N * N)
  const dist = new Float32Array(N * N).fill(Infinity)
  const at = (x: number, z: number) => {
    const i = Math.floor((x + half) / cell)
    const j = Math.floor((z + half) / cell)
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i
  }
  for (const road of roads)
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]
      const [bx, bz] = road[k]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 1e-6) continue
      const a = Math.atan2(bz - az, bx - ax)
      const n = Math.ceil(len / (cell * 0.5))
      for (let s = 0; s <= n; s++) {
        const x = ax + ((bx - ax) * s) / n
        const z = az + ((bz - az) * s) / n
        const c = at(x, z)
        if (c < 0) continue
        const cx = -half + ((c % N) + 0.5) * cell
        const cz = -half + (Math.floor(c / N) + 0.5) * cell
        const d = Math.hypot(cx - x, cz - z)
        if (d < dist[c]) [dist[c], px[c], pz[c], ang[c]] = [d, x, z, a]
      }
    }
  // two sweeps: take a neighbour's nearest road point when it is nearer to this cell
  const relax = (c: number, o: number) => {
    if (Number.isNaN(px[o])) return
    const cx = -half + ((c % N) + 0.5) * cell
    const cz = -half + (Math.floor(c / N) + 0.5) * cell
    const d = Math.hypot(cx - px[o], cz - pz[o])
    if (d < dist[c]) [dist[c], px[c], pz[c], ang[c]] = [d, px[o], pz[o], ang[o]]
  }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const c = j * N + i
      if (i > 0) relax(c, c - 1)
      if (j > 0) {
        relax(c, c - N)
        if (i > 0) relax(c, c - N - 1)
        if (i < N - 1) relax(c, c - N + 1)
      }
    }
  for (let j = N - 1; j >= 0; j--)
    for (let i = N - 1; i >= 0; i--) {
      const c = j * N + i
      if (i < N - 1) relax(c, c + 1)
      if (j < N - 1) {
        relax(c, c + N)
        if (i < N - 1) relax(c, c + N + 1)
        if (i > 0) relax(c, c + N - 1)
      }
    }
  const data = tex.image.data as Uint8Array
  for (let c = 0; c < N * N; c++) {
    const has = Number.isFinite(dist[c])
    data[c * 4] = has ? Math.round((Math.cos(2 * ang[c]) * 0.5 + 0.5) * 255) : 255
    data[c * 4 + 1] = has ? Math.round((Math.sin(2 * ang[c]) * 0.5 + 0.5) * 255) : 128
    data[c * 4 + 2] = has ? Math.round(Math.min(1, dist[c] / ROAD_FIELD_MAX) * 255) : 255
    data[c * 4 + 3] = 255
  }
  tex.needsUpdate = true
}
