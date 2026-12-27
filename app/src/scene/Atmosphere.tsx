import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, type RefObject } from 'react'
import * as THREE from 'three'
import { SUN_POSITION } from './sky'

/** A sky gradient on a large inverted sphere: warm haze at the horizon, cool blue overhead. */
export function SkyDome({ horizon, zenith }: { horizon: string; zenith: string }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uH: { value: new THREE.Color(horizon) }, uZ: { value: new THREE.Color(zenith) } },
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform vec3 uH;
          uniform vec3 uZ;
          varying vec3 vDir;
          void main() {
            #include <logdepthbuf_fragment>
            float t = smoothstep(-0.02, 0.45, vDir.y);
            gl_FragColor = vec4(mix(uH, uZ, t), 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [horizon, zenith],
  )
  const cam = useThree((s) => s.camera)
  return (
    <mesh material={mat} renderOrder={-1} frustumCulled={false} position={cam.position}>
      <sphereGeometry args={[1200, 32, 16]} />
    </mesh>
  )
}

/**
 * Keeps the sun's shadow map tight round what the camera looks at: the light moves with the
 * controls' target along the sun direction, and the frustum widens as the camera pulls back,
 * so close views get crisp wall and tree shadows from a 2048 map.
 */
export function ShadowFollow({ light }: { light: RefObject<THREE.DirectionalLight> }) {
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3 } | null
  const camera = useThree((s) => s.camera)
  const dir = useMemo(() => new THREE.Vector3(...SUN_POSITION).normalize(), [])
  useFrame(() => {
    const l = light.current
    if (!l || !controls) return
    const t = controls.target
    const half = THREE.MathUtils.clamp(camera.position.distanceTo(t) * 0.75, 0.9, 150)
    // snap to shadow texels so edges do not shimmer while panning
    const texel = (half * 2) / l.shadow.mapSize.x
    const tx = Math.round(t.x / texel) * texel
    const tz = Math.round(t.z / texel) * texel
    l.position.set(tx + dir.x * 200, t.y + dir.y * 200, tz + dir.z * 200)
    l.target.position.set(tx, t.y, tz)
    l.target.updateMatrixWorld()
    const sc = l.shadow.camera
    if (sc.right !== half) {
      sc.left = sc.bottom = -half
      sc.right = sc.top = half
      sc.updateProjectionMatrix()
      l.shadow.bias = -Math.min(0.0004, (texel * 0.9) / (sc.far - sc.near))
      l.shadow.normalBias = Math.min(0.04, texel * 1.1) // in map units: a fixed one would swallow a house's shadow
    }
  })
  return null
}
