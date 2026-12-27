import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { hash } from '../engine/hash'
import { riverPath, roadPath } from '../engine/roads'
import { catmullRom, type HeightFn } from '../engine/terrain'
import { bridgeSpan } from '../engine/city'
import { useT } from '../i18n'
import type { Battle, Phase, Vec2 } from '../schema/battle'
import { teamMaterial, teams } from './beasts'
import { civilBoats } from './boats'
import { buildingMaterial } from './buildings'
import { detailScale } from './World'

/**
 * Supply: the routes as ribbons on the map, and what moves on them - grain boats on the river; from the quays
 * carts, pack mules, camels and porters through the gates to the city squares, over the floating bridge and
 * down the lanes of the Mongol camps - laden one way and back empty on the other side of the road.
 */
type Status = 'open' | 'contested' | 'cut'
type By = 'river' | 'road' | 'street'
type Track = { length: number; at: (s: number, out: Float32Array) => void; points: Vec2[] }
type Leg = { id: string; by: By; track: Track; status: Status; color: string; share: number; mongol: boolean; deck: ((x: number, z: number) => boolean) | null }

const STATUS_COLOR = { open: null, contested: '#e0942a', cut: '#8b1e1e' } as const
/** Open routes glow: warm gold for a red-coloured side, cyan for a blue one (as on a campaign map). */
const openGlow = (factionColor: string | undefined) => {
  const c = new THREE.Color(factionColor ?? '#888')
  return c.r >= c.b ? '#ffcf5a' : '#5fe3ff'
}

/** A path at even steps, to be read by distance: x, z and the way it runs. */
function track(path: Vec2[], step: number): Track {
  const points: Vec2[] = [path[0]]
  let need = step
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    let t = need
    for (; t <= len; t += step) points.push([a[0] + ((b[0] - a[0]) * t) / len, a[1] + ((b[1] - a[1]) * t) / len])
    need = t - len
  }
  const n = points.length
  return {
    points,
    length: (n - 1) * step,
    at: (s, out) => {
      const f = Math.max(0, Math.min(n - 1.001, s / step))
      const i = Math.floor(f)
      const u = f - i
      const [a, b, p, q] = [points[i], points[i + 1], points[Math.max(0, i - 1)], points[Math.min(n - 1, i + 2)]]
      const [dx, dz] = [q[0] - p[0], q[1] - p[1]]
      const l = Math.hypot(dx, dz) || 1
      out[0] = a[0] + (b[0] - a[0]) * u
      out[1] = a[1] + (b[1] - a[1]) * u
      out[2] = dx / l
      out[3] = dz / l
    },
  }
}

export function Supply({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase }) {
  const { l, t } = useT()
  const real = !!battle.terrain.dem
  const wl = battle.terrain.waterLevel
  // the ways themselves do not change with the phase
  const ways = useMemo(
    () =>
      battle.supplyRoutes.map((r) => {
        const river = r.kind === 'river'
        const main = !real ? catmullRom(r.path, 12) : river ? riverPath(battle, height, r.path) : roadPath(battle, height, r.path)
        return {
          r,
          main: track(main, 0.25),
          branches: r.branches.map((q) => ({ q, track: track(q.kind === 'road' && real ? roadPath(battle, height, q.path) : catmullRom(q.path, 10), q.kind === 'road' ? 0.25 : 0.08) })),
        }
      }),
    [battle, height, real],
  )
  const legs = useMemo(() => {
    const colors = new Map(battle.factions.map((f) => [f.id, f.color]))
    const out: Leg[] = []
    for (const { r, main, branches } of ways) {
      const status = phase.supply.find((s) => s.route === r.id)?.status
      if (!status) continue
      const base = { status, color: STATUS_COLOR[status] ?? openGlow(colors.get(r.faction)), share: r.throughput, mongol: battle.factions.find((f) => f.id === r.faction)?.standard === 'tug' }
      out.push({ ...base, id: r.id, by: r.kind === 'river' ? 'river' : 'road', track: main, deck: null })
      branches.forEach(({ q, track }, i) => {
        if (q.over && phase.structuresRemoved.includes(q.over)) return
        const bridge = battle.structures.find((s) => s.id === q.over)
        let deck: Leg['deck'] = null
        if (bridge) {
          const { ends: [a, b] } = bridgeSpan(bridge, height, wl)
          const n = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
          deck = (x, z) => {
            const u = ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / n
            return u > 0 && u < 1 && Math.hypot(x - a[0] - u * (b[0] - a[0]), z - a[1] - u * (b[1] - a[1])) < 0.2
          }
        }
        out.push({ ...base, id: `${r.id}-${i}`, by: q.kind, track, deck })
      })
    }
    return out
  }, [ways, phase, battle, height, wl])
  return (
    <>
      {legs.map((g) => (
        <Ribbon key={g.id} leg={g} height={height} wl={wl} />
      ))}
      <Traffic legs={legs} height={height} wl={wl} scale={detailScale(battle) < 1 ? 1 : 16} />
      {ways.map(({ r, main }) => {
        const status = phase.supply.find((s) => s.route === r.id)?.status
        if (!status) return null
        const g = legs.find((q) => q.id === r.id)!
        const up = (p: Vec2, dy: number): [number, number, number] => [p[0], Math.max(height(p[0], p[1]), wl) + dy, p[1]]
        const [a, b] = [main.points[0], main.points[Math.min(12, main.points.length - 1)]]
        return (
          <group key={r.id}>
            {r.from && (
              // the place the route comes from, at its root; the arrow points on along the way, off the map
              <Html position={up(a, 1)} center zIndexRange={[15, 0]}>
                <div className="place-pin" style={{ '--fc': g.color } as React.CSSProperties}>
                  <i style={{ transform: `rotate(${(Math.atan2(a[0] - b[0], -(a[1] - b[1])) * 180) / Math.PI}deg)` }}>▲</i>
                  <span>{l(r.from)}</span>
                </div>
              </Html>
            )}
            <Html position={up(main.points[Math.floor(main.points.length * 0.55)], 1.2)} center zIndexRange={[15, 0]}>
              <div className={`supply-label ${status}`}>
                {status === 'cut' && <b>✕ </b>}
                {l(r.name)} · {t(status)}
              </div>
            </Html>
          </group>
        )
      })}
    </>
  )
}

/** A route drawn on the ground: a soft band with chevrons running the way the goods go; broken when contested or cut. */
function Ribbon({ leg, height, wl }: { leg: Leg; height: HeightFn; wl: number }) {
  const { track: way, by, share, status, color } = leg
  const geo = useMemo(() => {
    const n = way.points.length
    const pos = new Float32Array(n * 6)
    const dir = new Float32Array(n * 8) // across (x, z), side, distance
    const idx: number[] = []
    const o = new Float32Array(4)
    const step = way.length / Math.max(1, n - 1)
    for (let i = 0; i < n; i++) {
      way.at(i * step, o)
      const [x, z] = way.points[i]
      const y = Math.max(height(x, z), wl)
      for (const s of [0, 1]) {
        pos.set([x, y, z], (i * 2 + s) * 3)
        dir.set([-o[3], o[2], s * 2 - 1, i * step], (i * 2 + s) * 4)
      }
      if (i) idx.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aDir', new THREE.BufferAttribute(dir, 4))
    g.setIndex(idx)
    return g
  }, [way, height, wl])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color() }, uTime: { value: 0 }, uWide: { value: 1 }, uState: { value: 0 }, uLen: { value: 1 }, uTown: { value: 0 } },
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute vec4 aDir;
          uniform float uWide;
          varying float vSide;
          varying float vS;
          varying float vDist;
          varying float vW;
          void main() {
            vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
            vDist = distance(cameraPosition, p);
            vW = clamp(vDist * 0.0085, 0.05, 1.15) * uWide;
            p.xz += aDir.xy * aDir.z * vW;
            p.y += 0.012 + vDist * 0.0016;
            vSide = aDir.z;
            vS = aDir.w;
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform vec3 uColor;
          uniform float uTime, uState, uLen, uTown;
          varying float vSide;
          varying float vS;
          varying float vDist;
          varying float vW;
          void main() {
            #include <logdepthbuf_fragment>
            float t = abs(vSide);
            float e = fwidth(vSide);
            float core = 1.0 - smoothstep(0.52 - e, 0.52 + e, t);
            float rim = core * smoothstep(0.38 - e, 0.38 + e, t);
            float glow = (1.0 - smoothstep(0.4, 1.0, t)) * 0.3;
            // chevrons, as long as the band is wide at every distance: the period doubles as the camera backs off
            float lv = log2(max(vW * 9.0, 0.2));
            float per = exp2(floor(lv));
            float a = 0.0;
            for (int i = 0; i < 2; i++) {
              float pr = per * (i == 0 ? 1.0 : 2.0);
              float q = fract((vS - uTime * 0.35 * sqrt(pr)) / pr + t * vW * 0.8 / pr);
              float w = fwidth(vS) / pr;
              float c = smoothstep(0.0, 0.02 + w, q) * (1.0 - smoothstep(0.16, 0.18 + w, q));
              a += c * (i == 0 ? 1.0 - fract(lv) : fract(lv));
            }
            float moving = 1.0 - step(1.5, uState);
            vec3 col = mix(uColor * 0.62, uColor, 0.35) * (1.0 - 0.45 * rim) + (vec3(1.0, 0.98, 0.92) - uColor * 0.5) * a * moving * 0.75 * (1.0 - rim);
            float broken = 1.0;
            if (uState > 0.5) {
              float pr = per * 1.0;
              broken = mix(smoothstep(0.62, 0.58, fract(vS / pr)), smoothstep(0.62, 0.58, fract(vS / (pr * 2.0))), fract(lv));
            }
            float alpha = max(core * 0.86 * broken, glow * (0.35 + 0.65 * broken));
            // near the ground the road and what moves on it say it all
            alpha *= mix(0.0, 1.0, smoothstep(uTown > 0.5 ? 2.0 : 1.2, uTown > 0.5 ? 9.0 : 7.0, vDist));
            alpha *= smoothstep(0.0, 0.6, vS) * smoothstep(0.0, 0.35, uLen - vS);
            gl_FragColor = vec4(col, alpha);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  )
  useEffect(() => {
    mat.uniforms.uColor.value.set(color)
    mat.uniforms.uState.value = status === 'open' ? 0 : status === 'contested' ? 1 : 2
    mat.uniforms.uWide.value = (by === 'street' ? 0.42 : by === 'road' && leg.id.includes('-', leg.id.length - 2) ? 0.5 : 0.55 + share * 0.45) * (status === 'cut' ? 0.7 : 1)
    mat.uniforms.uTown.value = by === 'street' ? 1 : 0
    mat.uniforms.uLen.value = way.length
  }, [mat, color, status, by, share, way, leg.id])
  useEffect(() => () => geo.dispose(), [geo])
  useEffect(() => () => mat.dispose(), [mat])
  useFrame((_, dt) => {
    mat.uniforms.uTime.value += Math.min(dt, 0.1)
  })
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={3} raycast={() => {}} />
}

const CAP = 420
/** Boats 0-1, then the teams of beasts.ts. */
const KINDS = 7
/** What makes up a caravan on each kind of way. */
const SONG_ROAD = [2, 4, 2, 6, 4]
const MONGOL_ROAD = [3, 5, 3, 4, 2, 5]

/**
 * Everything on the move, all routes in one set of instanced meshes. Up close things are their true size and go
 * at a walk; from higher up they grow, and go faster with it, so that the traffic can still be seen to run.
 */
function Traffic({ legs, height, wl, scale }: { legs: Leg[]; height: HeightFn; wl: number; scale: number }) {
  const meshes = useMemo(() => {
    const boats = civilBoats(false)
    const walk = teamMaterial()
    return [boats[0], boats[3], ...teams()].map((g, i) => {
      const m = new THREE.InstancedMesh(g, i < 2 ? buildingMaterial('moving') : walk, CAP)
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      m.frustumCulled = false
      m.castShadow = m.receiveShadow = true
      m.raycast = () => {}
      m.count = 0
      return m
    })
  }, [])
  useEffect(
    () => () => {
      for (const m of meshes) {
        m.geometry.dispose()
        m.dispose()
      }
      ;(meshes[2].material as THREE.Material).dispose()
    },
    [meshes],
  )
  const v = useMemo(() => ({ gone: new Map<string, number>(), o: new Float32Array(4), m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), f: new THREE.Frustum(), pm: new THREE.Matrix4(), b: new THREE.Sphere(new THREE.Vector3(), 1) }), [])
  useFrame(({ camera, controls }, dt) => {
    const count = new Array<number>(KINDS).fill(0)
    v.f.setFromProjectionMatrix(v.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const target = (controls as unknown as { target?: THREE.Vector3 } | null)?.target
    // one size for all of them, by how far off the view is: sizes that differed along a road would make a
    // caravan bunch and stretch
    const d = target ? camera.position.distanceTo(target) : 60
    for (const g of legs) {
      if (g.status === 'cut') continue
      const river = g.by === 'river'
      const town = g.by === 'street'
      const size = scale > 1 ? scale : THREE.MathUtils.clamp(d * (river ? 0.055 : 0.1), 1, river ? 4.5 : town ? 4 : 9)
      // a walk near by; from further off as much faster as the view is wider, so it always crosses the screen at
      // about the same calm pace (a fixed speed stands still on the whole map)
      const speed = Math.max(river ? 0.055 : 0.03, Math.min(d, 130) * (river ? 0.009 : 0.005)) * (g.status === 'open' ? 1 : 0.8)
      const gone = (v.gone.get(g.id) ?? 0) + speed * Math.min(dt, 0.1)
      v.gone.set(g.id, gone)
      const mix = river ? [0, 0, 1] : g.mongol ? MONGOL_ROAD : SONG_ROAD
      const L = g.track.length
      const gap = (river ? 0.42 : 0.125) * size // nose to nose within a caravan
      const train = gap * mix.length
      const every = Math.max(train * 1.25, (river ? 9 : town ? 2.6 : 7) / Math.max(0.35, g.share)) * (g.status === 'open' ? 1 : 2.4)
      const trains = Math.max(1, Math.round(L / every))
      for (const way of [1, -1]) {
        for (let i = 0; i < trains; i++) {
          const head = (((gone * (way > 0 ? 1 : 1.15) + (i * L) / trains + (way > 0 ? 0 : 0.37 * L)) % L) + L) % L
          for (let j = 0; j < mix.length; j++) {
            const along = head - j * gap * (1 + hash(i * 5.1 + j * 2.3) * 0.25)
            if (along < 0) continue // still to set out
            const s = way > 0 ? along : L - along
            g.track.at(s, v.o)
            // out by one side of the road, home by the other
            const lane = (river ? 0.16 : 0.022) * size ** (river ? 0.8 : 1)
            const x = v.o[0] - v.o[3] * lane * way
            const z = v.o[1] + v.o[2] * lane * way
            const h = height(x, z)
            let y = Math.max(h, wl)
            if (river ? h > wl - 0.03 : h < wl + 0.012) {
              if (river || !g.deck?.(x, z)) continue // no boat on land, no cart on water
              y = wl + 0.022
            } else if (g.deck?.(x, z)) y = Math.max(y, wl + 0.022)
            v.p.set(x, y, z)
            v.b.center.copy(v.p)
            if (!v.f.intersectsSphere(v.b)) continue
            const kind = mix[j]
            if (count[kind] >= CAP) continue
            // they come out of the gate and go in at the door, not out of thin air
            const show = THREE.MathUtils.clamp(Math.min(along, L - along) / (0.12 * size), 0, 1)
            v.q.setFromAxisAngle(v.up, Math.atan2(-v.o[2] * way, -v.o[3] * way))
            meshes[kind].setMatrixAt(count[kind]++, v.m.compose(v.p, v.q, v.s.setScalar(size * show)))
          }
        }
      }
    }
    meshes.forEach((m, k) => {
      m.count = count[k]
      m.visible = m.count > 0
      m.instanceMatrix.clearUpdateRanges()
      m.instanceMatrix.addUpdateRange(0, m.count * 16)
      m.instanceMatrix.needsUpdate = m.visible
    })
  })
  return (
    <>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </>
  )
}

