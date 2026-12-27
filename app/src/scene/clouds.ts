import * as THREE from 'three'

/**
 * Thin clouds passing before the sun. The shade is taken off the sunlight itself, in three's own light
 * loop, so it lies on the ground, roofs, walls, trees, men and ships alike, moves over them together, and
 * leaves the light of the sky. The water (its own shader) uses the same function.
 */

/** x, z the drift in map units; the depth of the shade, 0-1. A plain array: three shares it between materials instead of copying it. */
export const uCloud = { value: new Float32Array([0, 0, 0, 0]) }

export const CLOUDS = /* glsl */ `
uniform vec4 uCloud;
float cloudLight(vec3 p) {
  vec2 q = (p.xz - uCloud.xy) * 0.052;
  q += 0.55 * vec2(sin(q.y * 1.7 + 0.6), sin(q.x * 1.3 + 2.1));
  float c = sin(q.x * 1.9 + 1.1 * sin(q.y * 1.1)) + sin(q.y * 2.3 + 1.3 * sin(q.x * 0.9 + 1.7)) + 0.45 * sin(q.x * 4.7 + q.y * 3.9);
  return 1.0 - uCloud.z * smoothstep(0.35, 1.9, c);
}
`

const LIGHT = 'getDirectionalLightInfo( directionalLight, directLight );'
const chunks = THREE.ShaderChunk as Record<string, string>
if (!chunks.lights_pars_begin.includes('cloudLight')) {
  if (!chunks.lights_fragment_begin.includes(LIGHT)) console.warn('clouds: three.js changed its light loop; no cloud shade')
  chunks.lights_pars_begin += CLOUDS
  chunks.lights_fragment_begin = chunks.lights_fragment_begin.replace(LIGHT, `${LIGHT}\ndirectLight.color *= cloudLight( cameraPosition - transpose( mat3( viewMatrix ) ) * vViewPosition );`)
  for (const name of ['lambert', 'phong', 'standard', 'physical', 'toon'] as const) (THREE.ShaderLib[name].uniforms as Record<string, THREE.IUniform>).uCloud = uCloud
}
