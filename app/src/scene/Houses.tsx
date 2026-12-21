import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { hash } from '../engine/formation'
import { ModelOr, type Instance } from './InstancedModel'

/**
 * House types, so a town is not one house repeated:
 *  0 the Song house model (house_song.glb; a plain gabled house if it is missing)
 *  1 a two-storey shop-house (樓): plastered walls, a timber band, a skirt eave under the roof
 *  2 a long timber hall: a warehouse on the quay, a granary
 *  3 a thatched cottage (茅屋) of mud walls: farms and the edge of town
 *  4 a hall on a stone plinth with red walls and a hipped roof: a temple or an official's hall
 */
export type HouseKind = 0 | 1 | 2 | 3 | 4
export type HouseItem = { x: number; y: number; z: number; rot: number; scale: number; kind: HouseKind }

/** Pick a house type from weights, by a hash. */
export function pickKind(k: number, weights: [HouseKind, number][]): HouseKind {
  const total = weights.reduce((a, [, w]) => a + w, 0)
  let r = (hash(k) + 0.5) * total
  for (const [kind, w] of weights) if ((r -= w) <= 0) return kind
  return weights[weights.length - 1][0]
}

const TILE = '#4a4c50'
const gable = (len: number, depth: number, rise: number) => {
  const s = new THREE.Shape()
  s.moveTo(-depth / 2, 0)
  s.lineTo(depth / 2, 0)
  s.lineTo(0, rise)
  s.closePath()
  return new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2).rotateY(Math.PI / 2)
}
const box = (w: number, h: number, d: number, y: number) => new THREE.BoxGeometry(w, h, d).translate(0, y + h / 2, 0)

type Part = { geo: THREE.BufferGeometry; color: string }
const PARTS: Record<HouseKind, () => Part[]> = {
  0: () => [
    { geo: box(0.9, 0.42, 0.68, 0), color: '#e9e2d2' },
    { geo: gable(1.08, 0.88, 0.36).translate(0, 0.42, 0), color: TILE },
  ],
  1: () => [
    { geo: box(0.86, 0.78, 0.68, 0), color: '#ece5d6' },
    { geo: box(0.9, 0.06, 0.72, 0.36), color: '#6b4a30' },
    { geo: box(1.08, 0.035, 0.9, 0.4), color: TILE },
    { geo: gable(1.02, 0.84, 0.32).translate(0, 0.78, 0), color: TILE },
  ],
  2: () => [
    { geo: box(1.5, 0.42, 0.66, 0), color: '#7a5a3c' },
    { geo: gable(1.66, 0.86, 0.3).translate(0, 0.42, 0), color: '#55575a' },
  ],
  3: () => [
    { geo: box(0.78, 0.36, 0.58, 0), color: '#b59a6a' },
    { geo: gable(0.96, 0.82, 0.44).translate(0, 0.36, 0), color: '#8f7546' },
  ],
  4: () => [
    { geo: box(1.3, 0.1, 1.0, 0), color: '#b9b0a0' },
    { geo: box(1.0, 0.48, 0.7, 0.1), color: '#8e3a2a' },
    { geo: new THREE.ConeGeometry(0.82, 0.38, 4).rotateY(Math.PI / 4).scale(1, 1, 0.78).translate(0, 0.58 + 0.19, 0), color: TILE },
  ],
}

function Procedural({ kind, items }: { kind: HouseKind; items: HouseItem[] }) {
  const parts = useMemo(() => PARTS[kind](), [kind])
  const refs = useRef<(THREE.InstancedMesh | null)[]>([])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    const c = new THREE.Color()
    for (const [pi, mesh] of refs.current.entries()) {
      if (!mesh) continue
      items.forEach((h, i) => {
        q.setFromAxisAngle(up, h.rot)
        m.compose(new THREE.Vector3(h.x, h.y, h.z), q, new THREE.Vector3(h.scale, h.scale, h.scale))
        mesh.setMatrixAt(i, m)
        mesh.setColorAt(i, c.set(parts[pi].color).offsetHSL(0, 0, hash(i * 2.7 + pi) * 0.06))
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }, [items, parts])
  useLayoutEffect(() => () => parts.forEach((p) => p.geo.dispose()), [parts])
  if (!items.length) return null
  return (
    <>
      {parts.map((p, i) => (
        <instancedMesh key={`${i}-${items.length}`} ref={(r) => void (refs.current[i] = r)} args={[p.geo, undefined, items.length]} castShadow receiveShadow>
          <meshStandardMaterial roughness={0.9} />
        </instancedMesh>
      ))}
    </>
  )
}

/** Draws a mixed set of houses: kind 0 from the house model, the others procedurally. */
export function HouseSet({ items }: { items: HouseItem[] }) {
  const byKind = useMemo(() => {
    const m = new Map<HouseKind, HouseItem[]>([[0, []], [1, []], [2, []], [3, []], [4, []]])
    for (const h of items) m.get(h.kind)!.push(h)
    return m
  }, [items])
  const model = useMemo(
    () => (info: { footprint: [number, number] }): Instance[] =>
      byKind.get(0)!.map((h, i) => ({
        x: h.x,
        y: h.y,
        z: h.z,
        rot: h.rot,
        scale: (h.scale * 1.08) / info.footprint[0],
        tint: new THREE.Color(1, 1, 1).offsetHSL(0, 0, hash(i * 2.7) * 0.08 - 0.04),
      })),
    [byKind],
  )
  return (
    <>
      <ModelOr name="house_song" instances={model} fallback={<Procedural kind={0} items={byKind.get(0)!} />} />
      {([1, 2, 3, 4] as HouseKind[]).map((k) => (
        <Procedural key={k} kind={k} items={byKind.get(k)!} />
      ))}
    </>
  )
}
