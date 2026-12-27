import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { uCloud } from './clouds'

/** One wind for the whole map: x, y the way it blows (x, z), z the time in seconds, w its strength. */
export const uWind = { value: new THREE.Vector4(0.86, 0.51, 0, 1) }

/** Keeps the wind blowing. */
export function Wind() {
  useFrame((_, dt) => {
    const t = Math.min(dt, 0.1)
    uWind.value.z = (uWind.value.z + t) % 7200
    // the clouds sail with it, slowly: a shade takes a minute or two to cross a city
    uCloud.value[0] += uWind.value.x * t * 0.16
    uCloud.value[1] += uWind.value.y * t * 0.16
    uCloud.value[2] = 0.6
  })
  return null
}

/** `gust(p)`: how hard it blows at p (map units) now, 0..1; gusts travel downwind in broken fronts. `sway(M, p, d)` bends a vertex by d in world units. */
export const WIND = /* glsl */ `
uniform vec4 uWind;
float gust(vec2 p) {
  float a = dot(p, uWind.xy);
  float c = dot(p, vec2(-uWind.y, uWind.x));
  float t = uWind.z;
  float g = sin(a * 1.7 - t * 0.9 + 1.4 * sin(c * 0.8 + t * 0.11)) + 0.6 * sin(a * 4.3 - t * 1.7 + 1.2 * sin(c * 2.1 - t * 0.23) + 2.0);
  return clamp(0.5 + 0.32 * g, 0.0, 1.0) * uWind.w;
}
vec3 sway(mat4 M, vec3 p, vec2 d) {
  vec3 w = vec3(d.x, 0.0, d.y);
  return p + vec3(dot(M[0].xyz, w) / dot(M[0].xyz, M[0].xyz), 0.0, dot(M[2].xyz, w) / dot(M[2].xyz, M[2].xyz));
}
`

/** Cloth in the side's colours on ships: streamers (uv.x from 5000, 0-1 along the cloth; uv.y its size) ripple. */
export function flagMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = uWind
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${WIND}`).replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
if (uv.x > 4999.0) {
  float along = uv.x - 5000.0;
  float t = uWind.z * 5.5 + float(gl_InstanceID) * 1.7 + position.z * 3.0;
  float g = 0.5 + 0.7 * gust(instanceMatrix[3].xz);
  transformed.x += uv.y * along * g * (0.22 * sin(along * 6.5 - t) + 0.08 * sin(along * 12.0 - t * 1.7));
  transformed.y += uv.y * along * (0.10 * sin(along * 5.0 - t * 0.8) - 0.16 * (1.0 - g));
}`,
    )
  }
  return m
}
