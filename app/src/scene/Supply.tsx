import { Html, Line } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { HeightFn } from '../engine/terrain'
import { riverPath, roadPath } from '../engine/roads'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'

const STATUS_COLOR = { open: null, contested: '#e0942a', cut: '#8b1e1e' } as const
/** Open routes glow: warm gold for a red-coloured side, cyan for a blue one (as on a campaign map). */
const openGlow = (factionColor: string | undefined) => {
  const c = new THREE.Color(factionColor ?? '#888')
  return c.r >= c.b ? '#ffcf5a' : '#5fe3ff'
}

/** Supply routes: line thickness = throughput, moving cargo while open, dashed + ✕ when cut. */
export function Supply({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase }) {
  const status = new Map(phase.supply.map((s) => [s.route, s.status]))
  const factionColor = new Map(battle.factions.map((f) => [f.id, f.color]))
  return (
    <>
      {battle.supplyRoutes.map((r) => {
        const st = status.get(r.id)
        if (!st) return null
        return (
          <Route
            key={r.id}
            route={r}
            status={st}
            color={STATUS_COLOR[st] ?? openGlow(factionColor.get(r.faction))}
            height={height}
            waterLevel={battle.terrain.waterLevel}
            // overland routes follow the road over the ground, river routes the channel (true-scale battles)
            path={!battle.terrain.dem ? r.path : r.kind === 'river' ? riverPath(battle, height, r.path) : roadPath(battle, height, r.path)}
          />
        )
      })}
    </>
  )
}

function Route(props: {
  route: Battle['supplyRoutes'][number]
  status: 'open' | 'contested' | 'cut'
  color: string
  height: HeightFn
  waterLevel: number
  path: Battle['supplyRoutes'][number]['path']
}) {
  const { route, status, color, height, waterLevel, path } = props
  const { l, t } = useT()
  const curve = useMemo(() => {
    const pts = path.map(([x, z]) => new THREE.Vector3(x, 0, z))
    const c = new THREE.CatmullRomCurve3(pts)
    return c
  }, [path])
  const points = useMemo(
    () =>
      curve.getSpacedPoints(Math.max(120, path.length * 2)).map((p) => new THREE.Vector3(p.x, Math.max(height(p.x, p.z), waterLevel) + 0.6, p.z)),
    [curve, height, waterLevel],
  )
  const cargoCount = status === 'cut' ? 0 : Math.max(2, Math.round(route.throughput * (status === 'open' ? 10 : 4)))
  const cargo = useRef<THREE.InstancedMesh>(null!)
  const m = useMemo(() => new THREE.Matrix4(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const tan = useMemo(() => new THREE.Vector3(), [])
  const q = useMemo(() => new THREE.Quaternion(), [])
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const one = useMemo(() => new THREE.Vector3(1, 1, 1), [])

  useFrame(({ clock }) => {
    if (!cargo.current) return
    const speed = status === 'open' ? 0.03 : 0.012
    for (let i = 0; i < cargoCount; i++) {
      const u = (clock.elapsedTime * speed + i / cargoCount) % 1
      curve.getPointAt(u, p)
      p.y = Math.max(height(p.x, p.z), waterLevel) + 0.7
      // bow to the way ahead: the boat's long (x) axis along the route's tangent here
      curve.getTangentAt(u, tan)
      q.setFromAxisAngle(up, Math.atan2(-tan.z, tan.x))
      m.compose(p, q, one)
      cargo.current.setMatrixAt(i, m)
    }
    cargo.current.instanceMatrix.needsUpdate = true
  })

  const mid = points[Math.floor(points.length * 0.55)]
  return (
    <group>
      {status !== 'cut' && (
        <Line points={points} color={color} lineWidth={7 + route.throughput * 6} transparent opacity={0.22} depthWrite={false} />
      )}
      <Line
        points={points}
        color={color}
        lineWidth={1.5 + route.throughput * 3.5}
        dashed={status !== 'open'}
        dashSize={2.2}
        gapSize={1.6}
        transparent
        opacity={status === 'cut' ? 0.85 : 0.95}
      />
      {cargoCount > 0 && (
        <instancedMesh key={cargoCount} ref={cargo} args={[undefined, undefined, cargoCount]} frustumCulled={false}>
          {route.kind === 'river' ? <boxGeometry args={[1.3, 0.4, 0.6]} /> : <boxGeometry args={[0.8, 0.6, 0.8]} />}
          <meshStandardMaterial color={route.kind === 'river' ? '#6b4a2b' : '#8a6d3b'} />
        </instancedMesh>
      )}
      {route.from && (() => {
        // the place the route comes from, at its root; the arrow points on along the road, off the map
        const [ax, az] = path[0]
        const [bx, bz] = path[Math.min(3, path.length - 1)]
        const ang = (Math.atan2(ax - bx, -(az - bz)) * 180) / Math.PI
        return (
          <Html position={[ax, Math.max(height(ax, az), waterLevel) + 1, az]} center zIndexRange={[15, 0]}>
            <div className="place-pin" style={{ '--fc': color } as React.CSSProperties}>
              <i style={{ transform: `rotate(${ang}deg)` }}>▲</i>
              <span>{l(route.from)}</span>
            </div>
          </Html>
        )
      })()}
      <Html position={[mid.x, mid.y + 1.2, mid.z]} center zIndexRange={[15, 0]}>
        <div className={`supply-label ${status}`}>
          {status === 'cut' && <b>✕ </b>}
          {l(route.name)} · {t(status)}
        </div>
      </Html>
    </group>
  )
}
