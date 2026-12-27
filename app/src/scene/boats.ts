import * as THREE from 'three'
import { cap } from './buildings'
import { Kit } from './kit'

/**
 * River craft and docks made in code, in metres. Boats lie along z with the bow at -z and the water at y = 0.
 * Proportions after Song river craft: broad, flat-bottomed, blunt at both ends, side platforms over the
 * water, a castle or cabin towards the stern, tall narrow sails stiffened with battens.
 */
type V3 = [number, number, number]

const HULL = '#54473a'
const DARKHULL = '#3d372b'
const WALE = '#6b5947'
const DECK = '#84755f'
const RED = '#7b3325'
const DARK = '#2b221c'
const MAT = '#8b7a53'
const STONE = '#a39c8f'
const PILE = '#5f5040'

/** Surfaces, as in buildings.ts: planked hulls and decks, dressed stone, woven matting and sails. */
const SKIN: Record<string, number> = { [STONE]: 3 }
for (const c of [HULL, DARKHULL, WALE, DECK, PILE, '#6d533b', '#66503b', '#6b5640', '#5a4937', '#7d5f43', '#8a6c4b', '#5b4a3a']) SKIN[c] = 2
for (const c of [MAT, '#a28a5c', '#7a6650']) SKIN[c] = 4
for (const c of ['#b9b09a', '#bdb5a2', '#b3a994', '#b09a6e', '#a99264']) SKIN[c] = 5 // sails

type Hull = { len: number; beam: number; draft: number; free: number; bow: number; stern: number; bowW: number; sternW: number }

/** A planked hull; gives back the deck's height and half width at any place along it. */
function hull(k: Kit, o: Hull, side = HULL) {
  const n = o.len > 15 ? 12 : 8
  const wide = (t: number) => (o.beam / 2) * (t < 0 ? 1 - (1 - o.bowW) * (-t) ** 2.6 : 1 - (1 - o.sternW) * t ** 3)
  const top = (t: number) => o.free + (t < 0 ? o.bow * (-t) ** 2.4 : o.stern * t ** 2.4)
  const low = (t: number) => -o.draft + (o.draft + top(t) * 0.55) * Math.abs(t) ** 4
  const rail = Math.min(0.9, o.free * 0.42)
  for (let i = 0; i < n; i++) {
    const [t0, t1] = [(i / n) * 2 - 1, ((i + 1) / n) * 2 - 1]
    const p = (t: number, w: number, f: number, s: number): V3 => [s * wide(t) * w, low(t) + (top(t) - low(t)) * f, (t * o.len) / 2]
    for (const s of [-1, 1]) {
      const strake = (w0: number, f0: number, w1: number, f1: number, c: string, sh: number) => k.quad(p(t0, w0, f0, s), p(t1, w0, f0, s), p(t1, w1, f1, s), p(t0, w1, f1, s), c, sh)
      strake(0.66, 0, 0.93, 0.46, DARKHULL, 0.9)
      strake(0.93, 0.46, 0.98, 0.72, side, 0.92 + 0.1 * (i % 2))
      strake(0.98, 0.72, 1, 0.9, side, 1.12)
      strake(1.03, 0.9, 1.03, 1, WALE, 1.05)
      // the bulwark's inner side
      k.quad([s * wide(t0) * 0.94, top(t0), (t0 * o.len) / 2], [s * wide(t1) * 0.94, top(t1), (t1 * o.len) / 2], [s * wide(t1) * 0.94, top(t1) - rail, (t1 * o.len) / 2], [s * wide(t0) * 0.94, top(t0) - rail, (t0 * o.len) / 2], side, 0.7)
    }
    // deck, in planks of two tones
    const d = (t: number, s: number): V3 => [s * wide(t) * 0.95, top(t) - rail, (t * o.len) / 2]
    k.quad(d(t0, -1), d(t0, 1), d(t1, 1), d(t1, -1), DECK, 0.85 + 0.12 * (i % 2))
  }
  for (const t of [-1, 1]) {
    const [w, z] = [wide(t), (t * o.len) / 2]
    k.quad([-w * 0.66, low(t), z], [w * 0.66, low(t), z], [w, top(t), z], [-w, top(t), z], side, 1.05)
    k.beam([-w - 0.25, top(t), z], [w + 0.25, top(t), z], 0.3, 0.35, WALE)
  }
  // the rudder
  k.quad([0, top(1) * 0.8, o.len / 2 + 0.1], [0, top(1) * 0.8, o.len / 2 + o.len * 0.035], [0, -o.draft, o.len / 2 + o.len * 0.05], [0, -o.draft, o.len / 2 - 0.2], DARKHULL)
  return { deck: (z: number) => top((z * 2) / o.len) - rail, half: (z: number) => wide((z * 2) / o.len), top: (z: number) => top((z * 2) / o.len) }
}

/** A mast with a battened sail, `turn` radians off the keel; with `dye`, every third panel goes to the coloured parts. */
function rig(k: Kit, x: number, z: number, y: number, mast: number, w: number, turn: number, cloth: string, dye?: Kit) {
  k.post(x, y, y + mast, z, Math.max(0.12, mast * 0.013), PILE)
  const foot = y + mast * 0.17
  const h = mast * 0.76
  const n = Math.max(5, Math.round(h / 1.7))
  const at = (u: number, v: number): V3 => {
    // hung from its fore third, narrower and raked at the head, bellied by the wind
    const a = (u - 0.3) * w * (1 - 0.3 * v ** 2) + v * v * w * 0.08
    const belly = Math.sin(Math.PI * u) * w * 0.12
    return [x + 0.25 + Math.sin(turn) * a + Math.cos(turn) * belly, foot + v * h + (u - 0.3) * w * 0.16 * v, z + Math.cos(turn) * a - Math.sin(turn) * belly]
  }
  for (let j = 0; j < n; j++) {
    const [v0, v1] = [j / n, (j + 1) / n]
    const to = dye && j % 3 === 1 ? dye : k
    for (let i = 0; i < 3; i++) {
      const [u0, u1] = [i / 3, (i + 1) / 3]
      to.quad(at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1), to === dye ? '#e6ddd0' : cloth, [0.8, 0.8, 1.02, 1.02], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [(to === dye ? 0 : -5000) + u * w, v * h] as [number, number]))
    }
    k.beam(at(0, v0), at(1, v0), 0.12, 0.16, PILE, 0.8)
  }
  k.beam(at(0, 1), at(1, 1), 0.16, 0.2, PILE)
  for (const s of [-1, 1]) k.beam([x, y + mast * 0.95, z], [x + s * w * 0.42, y, z + w * 0.7], 0.06, 0.06, DARK)
}

/** A streamer on a staff. */
function flag(k: Kit, dye: Kit, x: number, y: number, z: number, h: number, size: number) {
  k.beam([x, y, z], [x, y + h, z], 0.12, 0.12, PILE)
  for (let i = 0; i < 3; i++) {
    const p = (j: number, t: number): V3 => [x + Math.sin(j * 1.4) * size * 0.14, y + h - 0.1 - t * size * 0.62 - j * 0.05 * size, z + 0.05 + (j / 3) * size]
    dye.quad(p(i, 1 - i * 0.12), p(i + 1, 1 - (i + 1) * 0.12), p(i + 1, 0), p(i, 0), '#ffffff', 0.85 + 0.15 * (i % 2), [[i, 0], [i + 1, 0], [i + 1, 1], [i, 1]].map(([j]) => [5000 + j / 3, size * 0.077] as [number, number]))
  }
}

/** Men standing on deck: a coat in the side's colour, a dark helmet. */
function men(k: Kit, dye: Kit, x: number, y: number, z: number) {
  dye.box(x, y, z, 0.6, 1.25, 0.45, '#d9d2c6', 0.75 + 0.25 * k.rand(), 0.06)
  k.box(x, y + 1.25, z, 0.3, 0.4, 0.3, '#4b4640')
}

/** A fighting deck's screen: timber boards pierced with loopholes, a row of shields hung along the top. */
function screen(k: Kit, dye: Kit, w: number, l: number, y: number, z: number, h: number, shields = true) {
  k.box(0, y, z, w, h, l, HULL, 1.02, 0.12)
  for (const s of [-1, 1]) {
    const n = Math.round(l / 2.3)
    for (let i = 0; i < n; i++) {
      const c = z - l / 2 + ((i + 0.5) * l) / n
      k.box(s * (w / 2 - 0.02), y + h * 0.42, c, 0.16, h * 0.22, 0.5, DARK)
      if (shields) (i % 2 ? k : dye).box(s * (w / 2 + 0.02), y + h * 0.78, c, 0.22, 1.15, (l / n) * 0.84, i % 2 ? '#8b6f4c' : '#e0d8ca', 0.95)
    }
    const m = Math.round(w / 2.3)
    for (let i = 0; i < m; i++) if (shields) (i % 2 ? dye : k).box(-w / 2 + ((i + 0.5) * w) / m, y + h * 0.78, z + s * (l / 2 + 0.02), (w / m) * 0.84, 1.15, 0.22, i % 2 ? '#e0d8ca' : '#8b6f4c', 0.95)
  }
  k.box(0, y + h - 0.05, z, w + 0.5, 0.2, l + 0.5, DECK, 0.9)
  // heavy posts, standing up past the deck, and the rails between them
  const p = Math.max(2, Math.round(l / 4.6))
  for (const s of [-1, 1]) {
    for (let i = 0; i <= p; i++) k.box(s * (w / 2 + 0.05), y - 0.2, z - l / 2 + (i * l) / p, 0.42, h + 1.2, 0.42, WALE, 1.1)
    k.beam([s * (w / 2 + 0.05), y + h + 0.75, z - l / 2], [s * (w / 2 + 0.05), y + h + 0.75, z + l / 2], 0.14, 0.18, WALE)
    k.beam([s * (w / 2 + 0.1), y + 0.1, z - l / 2], [s * (w / 2 + 0.1), y + 0.1, z + l / 2], 0.3, 0.35, WALE)
  }
}

const oars = (k: Kit, half: (z: number) => number, z0: number, z1: number, n: number, y: number, reach: number) => {
  for (let i = 0; i < n; i++)
    for (const s of [-1, 1]) {
      const z = z0 + ((z1 - z0) * i) / (n - 1)
      const w = half(z)
      k.beam([s * w * 0.9, y, z], [s * (w + reach), -0.35, z + reach * 0.28], 0.13, 0.13, WALE)
      k.beam([s * (w + reach * 0.8), 0.05, z + reach * 0.22], [s * (w + reach * 1.05), -0.55, z + reach * 0.3], 0.1, 0.42, WALE, 1.1)
    }
}

/** 0 the tower ship (樓船): three fighting storeys, paddle wheels at the sides. */
function towerShip(k: Kit, dye: Kit) {
  const h = hull(k, { len: 46, beam: 14, draft: 2.2, free: 3.4, bow: 2.4, stern: 3.2, bowW: 0.52, sternW: 0.72 })
  const y = h.deck(0)
  // side platforms, and the wheels turning under them (車船)
  for (const s of [-1, 1]) {
    k.box(s * 7.6, y + 0.4, 1, 2.2, 0.3, 27, DECK, 0.95)
    for (let i = 0; i < 4; i++) {
      const z = -9 + i * 6.7
      k.box(s * 7.7, 2.1, z, 1.5, 1.6, 4.4, HULL, 1.1, 0.1)
      for (let b = 0; b < 8; b++) {
        const a = (b / 8) * Math.PI * 2
        k.beam([s * 7.7, 0.9, z], [s * 7.7, 0.9 + Math.sin(a) * 2, z + Math.cos(a) * 2], 1.1, 0.14, WALE, 0.8)
      }
    }
  }
  screen(k, dye, 12.6, 28, y, 1, 3.6)
  screen(k, dye, 10.2, 20, y + 3.6, 3, 3.3)
  screen(k, dye, 7.6, 11, y + 6.9, 5.5, 3)
  k.place(0, 7)
  for (const [x, z] of [[-2.6, -2], [2.6, -2], [-2.6, 2], [2.6, 2]]) k.post(x, y + 9.9, y + 12.6, z, 0.2, RED)
  cap(k, 1, y + 12.5, 4.1, 3.6, 1.5, 0, 2.2)
  k.place()
  flag(k, dye, 0, y + 14.6, 7, 5, 4.4)
  flag(k, dye, 0, h.deck(-20), -20.5, 7, 3.6)
  for (const s of [-1, 1]) flag(k, dye, s * 4.4, y + 6.9, -5.6, 5, 2.6)
  // the bow: a trebuchet's frame and its throwing arm
  const by = h.deck(-15)
  for (const s of [-1, 1]) for (const z of [-17.5, -14.5]) k.beam([s * 1.8, by, z], [s * 0.6, by + 4.4, -16], 0.3, 0.3, PILE)
  k.beam([-1.2, by + 4.4, -16], [1.2, by + 4.4, -16], 0.3, 0.3, PILE)
  k.beam([0, by + 2, -12], [0, by + 8, -20.5], 0.28, 0.28, WALE)
  rig(k, 0, -9.6, y + 3.6, 19, 6.4, 0.7, '#b9b09a', dye)
  for (let i = 0; i < 9; i++) men(k, dye, (i % 2 ? 1 : -1) * (4.3 + (i % 3) * 0.2), y + 6.95, -5 + i * 1.1)
  for (let i = 0; i < 8; i++) men(k, dye, -3 + (i % 4) * 2, by, -19 + (i >> 2) * 6.6)
}

/** 1 a war junk (鬥艦): one screened fighting deck, a castle astern, two sails and a bank of oars. */
function warJunk(k: Kit, dye: Kit) {
  const h = hull(k, { len: 31, beam: 9.6, draft: 1.6, free: 2.5, bow: 1.8, stern: 2.5, bowW: 0.5, sternW: 0.66 })
  const y = h.deck(0)
  for (const s of [-1, 1]) k.box(s * 5, y + 0.3, 0.6, 1.8, 0.25, 16, DECK, 0.95)
  screen(k, dye, 8.4, 16, y, 1.4, 2.7)
  screen(k, dye, 6.2, 6.4, y + 2.7, 6, 2.5)
  k.box(0, h.deck(12.5), 12.4, 5, 2.2, 3.4, HULL, 1.1)
  cap(k, 1, h.deck(12.5) + 2.1, 3.1, 2.4, 3.1, 0, 1, MAT)
  // (the matted roof lies athwart, over the steersman)
  oars(k, h.half, -8, 7, 8, 1.9, 4.6)
  rig(k, 0, -2.6, y + 2.7, 17, 6, 0.55, '#bdb5a2', dye)
  rig(k, 0, -11, h.deck(-11), 12, 4.2, 0.8, '#b3a994')
  flag(k, dye, 0, y + 5.2, 8.6, 5, 3.4)
  for (let i = 0; i < 7; i++) men(k, dye, (i % 2 ? 1 : -1) * 2.6, y + 2.75, -5.6 + i * 1.3)
  for (let i = 0; i < 4; i++) men(k, dye, -1.4 + (i % 2) * 2.8, h.deck(-13), -13.6 + (i >> 1) * 1.6)
}

/** 2 three fast boats (走舸) keeping together: open, rowed, shields along the sides. */
function fastBoats(k: Kit, dye: Kit) {
  for (const [x, z, a] of [[0, -9.5, 0.05], [-8, 7, -0.06], [8, 9, 0.09]]) {
    k.place(x, z, a)
    dye.place(x, z, a)
    const h = hull(k, { len: 16.5, beam: 3.9, draft: 0.8, free: 1.25, bow: 1.1, stern: 1.2, bowW: 0.36, sternW: 0.55 })
    oars(k, h.half, -4.4, 4.6, 6, 1.1, 2.9)
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) (i % 2 ? k : dye).box(s * (h.half(-4 + i * 1.6) + 0.1), h.top(-4 + i * 1.6) - 0.35, -4 + i * 1.6, 0.14, 0.9, 1.2, i % 2 ? '#8b6f4c' : '#e0d8ca')
    for (let i = 0; i < 8; i++) men(k, dye, i % 2 ? 0.75 : -0.75, h.deck(0) - 0.1, -4 + (i >> 1) * 2.6)
    rig(k, 0, -2, h.deck(-2), 9, 3.2, 0.6, '#bdb5a2', a > 0 ? dye : undefined)
    flag(k, dye, 0, h.deck(7), 7.2, 4, 1.9)
  }
  k.place()
  dye.place()
}

/** 3 the covered ram (蒙衝): low and fast, roofed over with raw hide, ports for bows and spears, nothing on deck. */
function ram(k: Kit, dye: Kit) {
  const h = hull(k, { len: 21, beam: 5.4, draft: 1, free: 1.6, bow: 0.8, stern: 1.2, bowW: 0.42, sternW: 0.6 })
  const y = h.deck(0)
  // the hide roof, ridged, laced over ribs
  const n = 9
  for (let i = 0; i < n; i++) {
    const [z0, z1] = [-7.6 + (i * 14.6) / n, -7.6 + ((i + 1) * 14.6) / n]
    for (const s of [-1, 1]) {
      const p = (z: number, w: number, up: number): V3 => [s * h.half(z) * w, y + up, z]
      k.quad(p(z0, 0.98, 0), p(z1, 0.98, 0), p(z1, 0.9, 1.7), p(z0, 0.9, 1.7), '#5b4a3a', 0.9 + 0.1 * (i % 2))
      k.quad(p(z0, 0.9, 1.7), p(z1, 0.9, 1.7), [0, y + 2.7, z1], [0, y + 2.7, z0], '#7a6650', 0.86 + 0.2 * (i % 2))
      k.box(s * h.half((z0 + z1) / 2) * 0.96, y + 0.75, (z0 + z1) / 2, 0.14, 0.5, 0.55, DARK)
    }
  }
  k.quad([-h.half(-7.6) * 0.95, y, -7.6], [h.half(-7.6) * 0.95, y, -7.6], [0, y + 2.7, -7.6], [0, y + 2.7, -7.6], '#4a3d30')
  oars(k, h.half, -6, 6, 9, 1, 3.4)
  k.beam([0, 0.3, -9.6], [0, 0.5, -12.6], 0.5, 0.5, '#4b4640') // the beak
  flag(k, dye, 0, h.deck(8.4), 8.4, 5, 2.6)
  for (let i = 0; i < 3; i++) men(k, dye, -0.8 + i * 0.8, h.deck(8.8), 8.2 + (i % 2) * 0.9)
}

/**
 * 4 the relief's rafts (舫): three light boats lashed abreast, stores in the middle one, the hulls of the
 * outer two empty under a false deck of matting to carry it (宋史 張順傳); fire lances, crossbows and red lamps.
 */
function raft(k: Kit, dye: Kit) {
  for (const x of [-3.5, 0, 3.5]) {
    k.place(x, x ? 0.5 : 0)
    dye.place(x, x ? 0.5 : 0)
    const h = hull(k, { len: 14.5, beam: 3.3, draft: 0.6, free: 1.1, bow: 0.9, stern: 0.8, bowW: 0.42, sternW: 0.55 }, '#66503b')
    const y = h.deck(0)
    if (x) mat(k, 0.4, y + 0.1, 2.7, 7.4, 1)
    else for (let i = 0; i < 10; i++) k.box(-0.7 + (i % 2) * 1.4, y + (i > 7 ? 0.8 : 0), -3.2 + (i >> 1) * 1.5, 1.25, 0.8, 1.35, i % 3 ? '#a08d64' : '#7b6040', 0.85 + 0.25 * k.rand(), 0.1)
    for (let i = 0; i < 5; i++) men(k, dye, i % 2 ? 0.7 : -0.7, h.deck(-5), -5.6 + (i >> 1) * 0.9 + (i > 2 ? 9.6 : 0))
    if (x) for (let i = 0; i < 5; i++) (i % 2 ? k : dye).box(Math.sign(x) * (h.half(-4 + i * 2) + 0.1), h.top(-4 + i * 2) - 0.3, -4 + i * 2, 0.14, 0.95, 1.5, i % 2 ? '#8b6f4c' : '#e0d8ca')
  }
  k.place()
  dye.place()
  for (const z of [-3.6, 3.8]) k.beam([-5, 1.5, z], [5, 1.5, z], 0.3, 0.3, PILE)
  oars(k, () => 5, -3.4, 3.4, 5, 1.1, 2.6)
  rig(k, 0, -1.4, 1, 9.5, 3.6, 0.6, '#bdb5a2')
  k.beam([0, 1, 6.2], [0, 4.6, 6.2], 0.1, 0.1, PILE)
  k.box(0, 3.9, 6.45, 0.5, 0.7, 0.5, '#c8402c', 1.5) // the red lamp they knew each other by
  flag(k, dye, 0, 1, 6.8, 5.6, 2.2)
}

/** 5 a grain ship under escort: the river trader, with the side's colours and a guard aboard. */
function grainShip(k: Kit, dye: Kit) {
  CIVIL[0](k, false)
  flag(k, dye, 0, 5.8, 8.6, 5, 3)
  for (let i = 0; i < 6; i++) men(k, dye, (i % 2 ? 1 : -1) * 1.9, 1.2, -5.2 + i * 1.5)
}

export type Ship = { fixed: THREE.BufferGeometry; tinted: THREE.BufferGeometry }
/** The ships of a fleet by kind (engine/order.ts SHIP); `scale` is map units to the metre before the instance's own scale. */
export const warships = (scale: number): Ship[] =>
  [towerShip, warJunk, fastBoats, ram, raft, grainShip].map((make) => {
    const [k, dye] = [new Kit(1, SKIN), new Kit()]
    make(k, dye)
    return { fixed: k.build(scale), tinted: dye.build(scale) }
  })

/** A barrel of matting over a hold or a deck. */
function mat(k: Kit, z: number, y: number, w: number, l: number, h: number, c = MAT) {
  const n = 6
  for (let i = 0; i < n; i++) {
    const [a, b] = [(i / n) * Math.PI, ((i + 1) / n) * Math.PI]
    for (let j = 0; j < 3; j++) {
      const [z0, z1] = [z - l / 2 + (j * l) / 3, z - l / 2 + ((j + 1.08) * l) / 3]
      k.quad([Math.cos(a) * (w / 2), y + Math.sin(a) * h, z0], [Math.cos(b) * (w / 2), y + Math.sin(b) * h, z0], [Math.cos(b) * (w / 2 + 0.06), y + Math.sin(b) * h + 0.06, z1], [Math.cos(a) * (w / 2 + 0.06), y + Math.sin(a) * h + 0.06, z1], c, 0.82 + 0.12 * ((i + j) % 2))
    }
  }
  k.quad([-w / 2, y, z - l / 2 + 0.3], [w / 2, y, z - l / 2 + 0.3], [w * 0.3, y + h * 0.8, z - l / 2 + 0.3], [-w * 0.3, y + h * 0.8, z - l / 2 + 0.3], DARK)
  k.quad([-w / 2, y, z + l / 2 - 0.3], [w / 2, y, z + l / 2 - 0.3], [w * 0.3, y + h * 0.8, z + l / 2 - 0.3], [-w * 0.3, y + h * 0.8, z + l / 2 - 0.3], DARK)
}

const CIVIL: ((k: Kit, moored: boolean) => void)[] = [
  // 0 a river trader: matted hold, tiled cabin astern, two tan sails (furled at the quay)
  (k, moored) => {
    const h = hull(k, { len: 24, beam: 7.4, draft: 1.3, free: 2, bow: 1.5, stern: 2, bowW: 0.5, sternW: 0.66 }, '#6d533b')
    mat(k, -1.6, h.deck(0) + 0.3, 5.4, 9, 2.1)
    k.box(0, h.deck(6), 7.2, 5, 2.5, 5, '#8a6c4b', 1, 0.05)
    for (const s of [-1, 1]) for (const z of [6, 8.3]) k.box(s * 2.5, h.deck(6) + 1, z, 0.1, 0.9, 1.2, DARK)
    k.place(0, 7.2)
    cap(k, 1, h.deck(6) + 2.4, 3.3, 3.3, 3.3, 0, 1.3)
    k.place()
    if (moored) {
      for (const [z, m] of [[-6.8, 11], [2.9, 15]]) {
        k.post(0, h.deck(z), h.deck(z) + m, z, 0.18, PILE)
        k.beam([0.5, h.deck(z) + 3.2, z - 2.4], [0.5, h.deck(z) + 3.9, z + 2.8], 0.55, 0.8, '#a28a5c')
      }
    } else {
      rig(k, 0, 2.9, h.deck(0), 15, 5.4, 0.6, '#b09a6e')
      rig(k, 0, -7.4, h.deck(-7), 11, 3.8, 0.8, '#a99264')
    }
    for (let i = 0; i < 4; i++) k.box(-1.6 + (i % 2) * 1.9, h.deck(-9), -8.8 - (i >> 1) * 1.2, 1, 0.8, 0.9, '#8b7048', 0.85 + 0.1 * i)
  },
  // 1 a passenger boat with a roofed cabin and a skirt of matting
  (k) => {
    const h = hull(k, { len: 12.5, beam: 3.7, draft: 0.6, free: 1.1, bow: 0.8, stern: 0.7, bowW: 0.5, sternW: 0.6 }, '#66503b')
    k.box(0, h.deck(0), 1.2, 2.7, 1.75, 5.4, '#7d5f43')
    for (const s of [-1, 1]) for (const z of [-0.4, 1.2, 2.8]) k.box(s * 1.36, h.deck(0) + 0.7, z, 0.08, 0.7, 1, DARK)
    k.place(0, 1.2, Math.PI / 2)
    cap(k, 1, h.deck(0) + 1.7, 3.2, 2, 3.2, 0, 0.9)
    k.place()
    k.beam([0.5, h.deck(5), 5], [1.6, -0.6, 9.4], 0.12, 0.12, WALE) // the sculling oar
  },
  // 2 a sampan with a barrel of matting amidships
  (k) => {
    const h = hull(k, { len: 9, beam: 2.4, draft: 0.4, free: 0.75, bow: 0.7, stern: 0.55, bowW: 0.35, sternW: 0.5 }, '#6b5640')
    mat(k, 0.5, h.deck(0) + 0.1, 2, 3.4, 1.35)
    k.beam([0.3, h.deck(3.5) + 0.2, 3.6], [1.2, -0.5, 7], 0.1, 0.1, WALE)
  },
  // 3 a lighter loaded with sacks and crates
  (k) => {
    const h = hull(k, { len: 15, beam: 4.8, draft: 0.8, free: 1, bow: 0.5, stern: 0.5, bowW: 0.62, sternW: 0.66 }, '#5a4937')
    for (let i = 0; i < 14; i++) k.box(-1.3 + (i % 3) * 1.3, h.deck(0) + (i > 11 ? 0.85 : 0), -4.6 + Math.floor(i / 3) * 1.9, 1.15, 0.85, 1.6, i % 4 ? '#a08d64' : '#7b6040', 0.8 + 0.25 * k.rand(), i % 4 ? 0.12 : 0)
    k.beam([0.4, h.deck(6) + 0.3, 6], [1.4, -0.6, 10], 0.12, 0.12, WALE)
  },
]
export const CIVIL_LENGTH = [24, 12.5, 9, 15]
/** The civilian boats, in map units at true size; under way or lying at a quay with sails furled. */
export const civilBoats = (moored: boolean) =>
  CIVIL.map((make) => {
    const k = new Kit(1, SKIN)
    make(k, moored)
    return k.build()
  })

/* ------------------------------------------------------------------ */
/* Docks: the shore runs along x at z = 0, the bank rises towards -z by a metre in five, water lies at +z */

/** A face of dressed stones from (x0, z0) to (x1, z1), leaning back a little. */
function ashlar(k: Kit, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) {
  const len = Math.hypot(x1 - x0, z1 - z0)
  const rows = Math.max(1, Math.round((y1 - y0) / 0.75))
  for (let r = 0; r < rows; r++) {
    const [a, b] = [y0 + ((y1 - y0) * r) / rows, y0 + ((y1 - y0) * (r + 1)) / rows]
    const cols = Math.max(1, Math.round(len / 2))
    for (let c = 0; c < cols; c++) {
      const [t0, t1] = [Math.max(0, (c - (r % 2) * 0.5) / cols), Math.min(1, (c + 1 - (r % 2) * 0.5 + (c === cols - 1 ? 0.5 : 0)) / cols)]
      const wet = a < 0.7 ? 0.62 : 1
      const s = wet * (0.8 + 0.3 * k.rand())
      k.quad([x0 + (x1 - x0) * t0, a, z0 + (z1 - z0) * t0], [x0 + (x1 - x0) * t1, a, z0 + (z1 - z0) * t1], [x0 + (x1 - x0) * t1, b, z0 + (z1 - z0) * t1], [x0 + (x1 - x0) * t0, b, z0 + (z1 - z0) * t0], STONE, [s * 0.86, s * 0.86, s, s])
    }
  }
}

/** Steps up the bank from (z0, y0), `n` of them, climbing with the slope. */
function steps(k: Kit, x: number, w: number, z0: number, y0: number, n: number) {
  for (let i = 0; i < n; i++) k.box(x, y0 + i * 0.26 - 1.4, z0 - i * 1.3 - 0.65, w, 1.66, 1.32, STONE, 0.86 + 0.24 * k.rand())
  for (const s of [-1, 1]) k.beam([x + s * (w / 2 + 0.25), y0 + 0.1, z0], [x + s * (w / 2 + 0.25), y0 + n * 0.26 + 0.1, z0 - n * 1.3], 0.5, 0.9, STONE, 0.92)
}

/** A planked pier w wide from z0 out to z1 at height y, on braced piles, with mooring posts. */
function pier(k: Kit, x: number, w: number, z0: number, z1: number, y: number) {
  const n = Math.round((z1 - z0) / 0.55)
  for (let i = 0; i < n; i++) {
    const o = (k.rand() - 0.5) * 0.3
    k.box(x + o * 0.4, y - 0.16 + (k.rand() - 0.5) * 0.05, z0 + ((i + 0.5) * (z1 - z0)) / n, w + 0.3 + o, 0.16, (z1 - z0) / n - 0.06, DECK, 0.72 + 0.4 * k.rand())
  }
  for (const s of [-1, 1]) k.beam([x + s * w * 0.42, y - 0.36, z0], [x + s * w * 0.42, y - 0.36, z1], 0.3, 0.36, PILE, 0.9)
  const bays = Math.max(1, Math.round((z1 - z0) / 5))
  for (let i = 0; i <= bays; i++) {
    const z = z0 + 0.4 + (i * (z1 - z0 - 0.8)) / bays
    k.beam([x - w / 2 - 0.3, y - 0.6, z], [x + w / 2 + 0.3, y - 0.6, z], 0.34, 0.34, PILE)
    for (const s of [-1, 1]) {
      const high = i % 2 === 0 || i === bays
      k.post(x + s * (w / 2 + 0.05), -6, y + (high ? 1.15 : -0.3), z, 0.24, PILE, 0.9)
      if (high) k.box(x + s * (w / 2 + 0.05), y + 0.7, z, 0.62, 0.2, 0.62, '#6f624b')
    }
    k.beam([x - w / 2, y - 0.9, z + 0.25], [x + w / 2, -0.4, z + 0.25], 0.14, 0.24, PILE, 0.75)
    k.beam([x + w / 2, y - 0.9, z - 0.25], [x - w / 2, -0.4, z - 0.25], 0.14, 0.24, PILE, 0.75)
  }
}

function goods(k: Kit, x: number, y: number, z: number, n: number) {
  for (let i = 0; i < n; i++) {
    const [px, pz] = [x + (i % 3) * 1.4 + k.rand() * 0.3, z + Math.floor(i / 3) * 1.35 + k.rand() * 0.3]
    const r = k.rand()
    if (r < 0.4) k.box(px, y, pz, 1.1, 0.9, 1, '#83663f', 0.8 + 0.3 * k.rand())
    else if (r < 0.75) k.box(px, y, pz, 1.25, 0.75, 0.9, '#a8976f', 0.85 + 0.2 * k.rand(), 0.16)
    else k.post(px, y, y + 1.05, pz, 0.46, '#6a4a38', 1)
  }
}

/** An open shed on posts under matting. */
function shed(k: Kit, x: number, y: number, z: number, w: number, d: number) {
  for (const sx of [-1, 0, 1]) for (const sz of [-1, 1]) k.beam([x + (sx * w) / 2, y - 1, z + (sz * d) / 2], [x + (sx * w) / 2, y + 2.9, z + (sz * d) / 2], 0.24, 0.24, PILE)
  k.place(x, z)
  cap(k, 1, y + 2.8, w / 2 + 0.8, d / 2 + 0.9, w / 2 + 0.8, 0, 1.6, '#80704c')
  k.place()
}

/** The berths of each kind of dock: where a boat may lie (x, z, turn) and the longest it takes. */
export const BERTHS: [number, number, number, number][][] = [
  [[-7.6, 27, 0, 24], [7.4, 24, Math.PI, 24], [-20, 11, Math.PI / 2, 16], [20.5, 10.6, -Math.PI / 2, 16], [7, 39, 0.05, 10], [-6.6, 43.5, Math.PI, 9]],
  [[-4, 15, 0.04, 13], [4, 13, Math.PI, 13]],
  [[-8.5, 7.5, 0.3, 9.5], [-3, 8.4, -0.12, 9.5], [8, 7.4, 0.2, 9.5]],
]

const DOCKS: ((k: Kit) => void)[] = [
  // 0 a city wharf (碼頭): a stone quay built out from the bank, wide steps up it, and a long pier with a head
  (k) => {
    const [Y, B, F, H] = [2.7, -13, 5.5, 27] // its back is level with the bank
    ashlar(k, -H, F, H, F, -5, Y)
    for (const s of [-1, 1]) ashlar(k, s * H, B, s * H, F, -5, Y)
    for (let i = 0; i < 18; i++) for (let j = 0; j < 6; j++) k.quad([-H + (i * H) / 9, Y, B + 0.0 + ((j + 1) * (F - B)) / 6], [-H + ((i + 1) * H) / 9, Y, B + ((j + 1) * (F - B)) / 6], [-H + ((i + 1) * H) / 9, Y, B + (j * (F - B)) / 6], [-H + (i * H) / 9, Y, B + (j * (F - B)) / 6], STONE, 0.86 + 0.2 * k.rand())
    for (const s of [-1, 1]) k.box((s * (H + 3.4)) / 2, Y, F - 0.35, H - 3.4, 0.3, 0.8, STONE, 1.12) // coping, open at the pier
    k.box(0, Y - 2, B - 0.4, H * 2, 2.12, 0.9, STONE, 1) // the kerb along its back
    for (const s of [-1, 1]) {
      // water steps let into the quay's ends
      for (let i = 0; i < 8; i++) k.box(s * (H + 0.6 + i * 0.62), Y - 5.4 - i * 0.34, F - 2.4, 0.64, 5.2, 4.2, STONE, 0.8 + 0.2 * k.rand())
    }
    pier(k, 0, 5, F - 0.4, 40, 2.2)
    pier(k, 0, 17, 40, 46, 2.2)
    for (let i = 0; i < 9; i++) if (i !== 4) k.post(-24 + i * 6, Y, Y + 0.95, F - 1.2, 0.3, '#6e675c')
    shed(k, -17, Y, -5.6, 12, 6)
    shed(k, 17.5, Y, -6, 9.5, 5.6)
    goods(k, -21, Y, -7, 12)
    goods(k, 14.6, Y, -7, 9)
    goods(k, 8, Y, 0, 7)
    goods(k, -7, 2.2, 42, 6)
    goods(k, 4, 2.2, 42, 4)
    // a hoist for heavy goods
    for (const s of [-1, 1]) k.beam([-9 + s * 1.3, Y, 2.4], [-9, Y + 6.4, 4.2], 0.26, 0.26, PILE)
    k.beam([-9, Y, 0], [-9, Y + 6.4, 4.2], 0.26, 0.26, PILE)
    k.beam([-9, Y + 4.4, 1.2], [-9, Y + 7.6, 8.6], 0.24, 0.24, WALE)
    k.beam([-9, Y + 7.4, 8.4], [-9, Y + 1.8, 8.4], 0.07, 0.07, DARK)
    k.box(-9, Y + 0.9, 8.4, 1.1, 0.9, 1.1, '#a8976f', 1, 0.14)
    for (const x of [-2.9, 2.9]) {
      k.beam([x, 2.2, 6.4], [x, 7, 6.4], 0.2, 0.2, RED)
      k.box(x, 5.6, 6.8, 0.55, 0.9, 0.55, '#b5442f', 1.2)
    }
  },
  // 1 a timber landing: steps of logs down the bank, a narrow pier
  (k) => {
    pier(k, 0, 3, -9, 21, 1.9)
    goods(k, -5.4, 1.5, -8, 5)
    shed(k, 5.8, 1.9, -9.5, 5.4, 3.8)
  },
  // 2 stone steps into the water (河埠), where small boats put in
  (k) => {
    steps(k, 0, 13, 4.2, -1.2, 14)
    for (const s of [-1, 1]) {
      ashlar(k, s * 7.6, -4, s * 7.6, 3.4, -3, 1.6)
      k.box(s * 8.2, -3, -0.4, 1.3, 4.9, 7.8, STONE, 0.95)
      k.post(s * 8.2, 1.9, 2.9, 2.6, 0.3, '#6e675c')
    }
  },
]
export const docks = () =>
  DOCKS.map((make) => {
    const k = new Kit(1, SKIN)
    make(k)
    return k.build()
  })
