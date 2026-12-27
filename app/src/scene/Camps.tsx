import { useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { HeightFn } from '../engine/terrain'
import type { Battle } from '../schema/battle'
import { buildingMaterial } from './buildings'
import { buildCamp } from './camp'
import { flagGeometry, standardMaterial } from './Standards'
import { uWind, WIND } from './wind'

type Structure = Battle['structures'][number]

/** Which way a camp's gates face (radians, 0 south): where its `gates` stand, or north and south. */
export const campGates = (s: Structure) => (s.gates?.length ? s.gates.map((g) => Math.atan2(g.at[0], g.at[1])) : [Math.PI, 0])

/** A Mongol camp at true scale (camp.ts): one model near, a plainer one far off, its flags and its cooking fires. */
export function MongolCamp({ at, height, wl, y, color }: { at: Structure; height: HeightFn; wl: number; y: number; color: string }) {
  const camp = useMemo(() => {
    const ground = (x: number, z: number) => {
      const h = height(at.pos[0] + x / 100, at.pos[1] + z / 100)
      return h < wl + 0.015 ? null : (h - y) * 100
    }
    return buildCamp({ radius: Math.min(at.size[0], at.size[1]) * 50 - (at.kind === 'fort' ? 16 : 0), walled: at.kind === 'fort', gates: campGates(at), ground })
  }, [at, height, wl, y])
  const near = useRef<THREE.Mesh>(null!)
  const far = useRef<THREE.Mesh>(null!)
  const flags = useMemo(() => {
    const m = new THREE.InstancedMesh(flagGeometry(), standardMaterial(), camp.flags.length)
    m.castShadow = true
    m.raycast = () => {}
    return m
  }, [camp])
  useLayoutEffect(() => {
    const c = new THREE.Color(color)
    camp.flags.forEach((_, i) => flags.setColorAt(i, c))
  }, [camp, flags, color])
  useEffect(
    () => () => {
      camp.near.dispose()
      camp.far.dispose()
      flags.geometry.dispose()
      ;(flags.material as THREE.Material).dispose()
      flags.dispose()
    },
    [camp, flags],
  )
  const v = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), at: new THREE.Vector3(at.pos[0], y, at.pos[1]) }), [at, y])
  useFrame(({ camera }) => {
    const d = camera.position.distanceTo(v.at)
    const close = d < at.size[0] / 2 + 13
    near.current.visible = close
    far.current.visible = !close
    const yaw = -Math.atan2(uWind.value.y, uWind.value.x)
    v.q.setFromAxisAngle(v.up, yaw)
    const grow = THREE.MathUtils.clamp(d / 14, 1, 3)
    camp.flags.forEach((f, i) => flags.setMatrixAt(i, v.m.compose(v.p.set(f.x / 100, f.y / 100, f.z / 100), v.q, v.s.setScalar((f.h / 100) * grow))))
    flags.instanceMatrix.needsUpdate = true
    flags.visible = d < 70
  })
  return (
    <>
      <mesh ref={near} geometry={camp.near} material={buildingMaterial('placed')} castShadow receiveShadow />
      <mesh ref={far} geometry={camp.far} material={buildingMaterial('placed')} castShadow receiveShadow />
      <primitive object={flags} />
      <Smoke at={camp.fires} />
    </>
  )
}

const PUFFS = 9
/** Thin smoke from cooking fires, leaning and thinning downwind (metres about the camp's middle). */
function Smoke({ at }: { at: [number, number, number][] }) {
  const { geo, mat } = useMemo(() => {
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    geo.setAttribute('aFire', new THREE.InstancedBufferAttribute(new Float32Array(at.flatMap(([x, y, z], i) => Array.from({ length: PUFFS }, (_, k) => [x / 100, y / 100, z / 100, k / PUFFS + i * 0.37]).flat())), 4))
    geo.instanceCount = at.length * PUFFS
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uWind },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        ${WIND}
        attribute vec4 aFire;
        varying vec2 vQ;
        varying float vAge;
        void main() {
          float age = fract(aFire.w + uWind.z * 0.055);
          vec4 w = modelMatrix * vec4(aFire.xyz, 1.0);
          w.y += 0.012 + 0.30 * age;
          w.xz += uWind.xy * (0.05 * age + 0.34 * age * age) + 0.02 * age * vec2(sin(aFire.w * 40.0 + age * 5.0), cos(aFire.w * 31.0));
          vec4 mv = viewMatrix * w;
          mv.xy += position.xy * (0.010 + 0.075 * age);
          vQ = position.xy;
          vAge = age;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec2 vQ;
        varying float vAge;
        void main() {
          #include <logdepthbuf_fragment>
          float a = smoothstep(1.0, 0.0, length(vQ));
          gl_FragColor = vec4(vec3(0.62, 0.61, 0.59), a * a * 0.42 * smoothstep(0.0, 0.08, vAge) * (1.0 - vAge) * (1.0 - vAge));
          #include <colorspace_fragment>
        }`,
    })
    return { geo, mat }
  }, [at])
  useEffect(
    () => () => {
      geo.dispose()
      mat.dispose()
    },
    [geo, mat],
  )
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={5} />
}
