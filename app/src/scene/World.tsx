import { Html } from '@react-three/drei'
import { useMemo } from 'react'
import * as THREE from 'three'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'
import type { HeightFn } from '../engine/terrain'
import { hash } from '../engine/formation'

/** Watercolour-ish palette keyed on height above water. */
function terrainColor(h: number, wl: number, x: number, z: number, out: THREE.Color) {
  const rel = h - wl
  const n = hash(x * 0.37 + z * 0.11) * 0.06
  if (rel < 0.3) out.set('#c9b98f') // wet sand / bank
  else if (rel < 2.5) out.set('#a7ad7c') // paddies, low fields
  else if (rel < 7) out.set('#879268') // slopes
  else out.set('#6c7258') // hilltops
  out.offsetHSL(0, 0, n)
}

export function Terrain({ battle, height }: { battle: Battle; height: HeightFn }) {
  const geom = useMemo(() => {
    const [w, d] = battle.meta.mapSize
    const g = new THREE.PlaneGeometry(w, d, 220, 220)
    g.rotateX(-Math.PI / 2)
    const pos = g.attributes.position
    const colors = new Float32Array(pos.count * 3)
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const h = height(x, z)
      pos.setY(i, h)
      terrainColor(h, battle.terrain.waterLevel, x, z, c)
      colors.set([c.r, c.g, c.b], i * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    g.computeVertexNormals()
    return g
  }, [battle, height])

  const [w, d] = battle.meta.mapSize
  return (
    <>
      <mesh geometry={geom}>
        <meshStandardMaterial vertexColors roughness={1} metalness={0} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={battle.terrain.waterLevel}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#7d9ea3" transparent opacity={0.82} roughness={0.35} />
      </mesh>
    </>
  )
}

const WALL = '#a39a85'
const ROOF = '#4a3f38'

export function Structures({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase | undefined }) {
  const { l } = useT()
  const removed = new Set(phase?.structuresRemoved ?? [])
  return (
    <>
      {battle.structures.map((s) => {
        if (removed.has(s.id)) return null
        const y = Math.max(height(s.pos[0], s.pos[1]), battle.terrain.waterLevel)
        return (
          <group key={s.id} position={[s.pos[0], y, s.pos[1]]} rotation-y={(-s.rotation * Math.PI) / 180}>
            {s.kind === 'city' && <City w={s.size[0]} d={s.size[1]} seed={s.id.length} />}
            {s.kind === 'fort' && <Fort w={s.size[0]} d={s.size[1]} />}
            {s.kind === 'bridge' && <Bridge w={s.size[0]} d={s.size[1]} />}
            <Html position={[0, s.kind === 'bridge' ? 2 : 4.5, 0]} center className="map-label" zIndexRange={[10, 0]}>
              {l(s.name)}
            </Html>
          </group>
        )
      })}
    </>
  )
}

function City({ w, d, seed }: { w: number; d: number; seed: number }) {
  const t = 0.9
  const h = 2
  const houses = useMemo(() => {
    const out: [number, number, number, number][] = []
    for (let i = 0; i < 26; i++) {
      out.push([hash(i * 3.1 + seed) * (w - 4), hash(i * 7.7 + seed) * (d - 4), 0.8 + (hash(i) + 0.5) * 0.9, i])
    }
    return out
  }, [w, d, seed])
  return (
    <group>
      {/* walls */}
      <mesh position={[0, h / 2, -d / 2]}>
        <boxGeometry args={[w, h, t]} />
        <meshStandardMaterial color={WALL} />
      </mesh>
      <mesh position={[0, h / 2, d / 2]}>
        <boxGeometry args={[w, h, t]} />
        <meshStandardMaterial color={WALL} />
      </mesh>
      <mesh position={[-w / 2, h / 2, 0]}>
        <boxGeometry args={[t, h, d]} />
        <meshStandardMaterial color={WALL} />
      </mesh>
      <mesh position={[w / 2, h / 2, 0]}>
        <boxGeometry args={[t, h, d]} />
        <meshStandardMaterial color={WALL} />
      </mesh>
      {/* corner towers with roofs */}
      {[
        [-w / 2, -d / 2],
        [w / 2, -d / 2],
        [-w / 2, d / 2],
        [w / 2, d / 2],
        [0, -d / 2],
        [0, d / 2],
      ].map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position-y={1.5}>
            <boxGeometry args={[1.8, 3, 1.8]} />
            <meshStandardMaterial color={WALL} />
          </mesh>
          <mesh position-y={3.45} rotation-y={Math.PI / 4}>
            <coneGeometry args={[1.8, 0.9, 4]} />
            <meshStandardMaterial color={ROOF} />
          </mesh>
        </group>
      ))}
      {/* houses */}
      {houses.map(([x, z, s, i]) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position-y={0.35 * s}>
            <boxGeometry args={[1.2 * s, 0.7 * s, 0.9 * s]} />
            <meshStandardMaterial color="#d9cfb8" />
          </mesh>
          <mesh position-y={0.7 * s + 0.25 * s} rotation-y={Math.PI / 4}>
            <coneGeometry args={[0.95 * s, 0.5 * s, 4]} />
            <meshStandardMaterial color={ROOF} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function Fort({ w, d }: { w: number; d: number }) {
  const posts = []
  const n = 28
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    posts.push(
      <mesh key={i} position={[(Math.cos(a) * w) / 2, 0.8, (Math.sin(a) * d) / 2]}>
        <cylinderGeometry args={[0.22, 0.25, 1.6, 5]} />
        <meshStandardMaterial color="#6e5a42" />
      </mesh>,
    )
  }
  return (
    <group>
      {posts}
      <mesh position-y={1.2}>
        <cylinderGeometry args={[1.2, 1.4, 2.4, 6]} />
        <meshStandardMaterial color="#7d6a52" />
      </mesh>
    </group>
  )
}

function Bridge({ w, d }: { w: number; d: number }) {
  const boats = Math.floor(d / 1.3)
  return (
    <group position-y={0.05}>
      <mesh position-y={0.35}>
        <boxGeometry args={[w * 0.6, 0.12, d]} />
        <meshStandardMaterial color="#8a6a45" />
      </mesh>
      {Array.from({ length: boats }, (_, i) => (
        <mesh key={i} position={[0, 0.12, -d / 2 + 0.65 + i * 1.3]} rotation-z={Math.PI / 2}>
          <capsuleGeometry args={[0.3, w - 0.6, 2, 6]} />
          <meshStandardMaterial color="#5e4630" />
        </mesh>
      ))}
    </group>
  )
}
