import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { hash } from '../engine/formation'
import type { HeightFn } from '../engine/terrain'
import type { Battle } from '../schema/battle'
import { CLOUDS, uCloud } from './clouds'
import { useLandCover } from './landcover'
import { SKY_HORIZON, SKY_ZENITH, SUN_POSITION } from './sky'
import { tacticalLayers } from './tactical'

/* ------------------------------------------------------------------ */
/* Water: ripples carried by the solved current (tools/terrain/         */
/* build_flow.py), silt-coloured absorption over the real bed, the      */
/* scene's own sky in reflection                                        */
/* ------------------------------------------------------------------ */

const WATER_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
varying vec3 vWorld;
varying vec2 vMapUv;
uniform vec2 uSize;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vMapUv = wp.xz / uSize + 0.5;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
  #include <fog_vertex>
}`

const WATER_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform sampler2D uRipple;
uniform sampler2D uDepth;
uniform sampler2D uFlow;  // the current: x east, y south, |v| <= 1; row 0 = north
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uBody;       // the light scattered back by deep, silty water
uniform vec3 uAbsorb;     // absorption per map unit of water, per channel (red goes first)
uniform vec3 uSkyHorizon;
uniform vec3 uSkyZenith;
uniform float uDepthScale; // map units of water at uDepth = 1
uniform float uScale;   // ripple frequency
uniform float uBump;    // ripple normal strength
uniform float uReflect; // cap on sky reflection
uniform float uGlint;   // sun glitter strength
uniform float uFoam;
uniform float uLines;   // painted-map wave lines following the shore, seen from high up
uniform vec4 uBridge;   // a floating bridge's centre (xz) and the half size of its row of boats, 0 for none
uniform vec2 uBridgeDir; // the direction of its first axis
uniform sampler2D uMirror; // the scene seen in the water (useMirror)
uniform mat4 uMirrorM;     // world position -> its place in that picture
uniform float uMirrorOn;   // 0..1: fades out high up, where nothing standing on the bank would show
uniform sampler2D uZones; // operations map (tactical.ts): faction tint
uniform sampler2D uFronts; // and fronts / borders
varying vec3 vWorld;
varying vec2 vMapUv;

${CLOUDS}
vec4 ripple(vec2 p) { vec4 t = texture2D(uRipple, p); return vec4(t.xyz * 2.0 - 1.0, t.a); }

void main() {
  #include <logdepthbuf_fragment>
  // the plane spans the whole map: leave at once where it lies under land
  float depth = texture2D(uDepth, vMapUv).r; // 0 at the waterline .. 1 deep
  if (depth <= 0.0) discard;
  vec2 p = vWorld.xz;
  vec2 vel = texture2D(uFlow, vMapUv).rg * 2.0 - 1.0 - 0.004;
  vel *= smoothstep(0.02, 0.08, length(vel)); // 8-bit rounding must not drift the still water
  float dist = length(cameraPosition - vWorld);

  // the current carries the ripples: two copies, half a cycle apart, each reset while it is faded out,
  // so the pattern follows bends and islands without stretching. The phase varies over the surface, or
  // the whole river would pulse in step
  float ph = uTime * 0.22 + texture2D(uRipple, p * 0.011).a;
  float f0 = fract(ph), f1 = fract(ph + 0.5);
  float m = abs(1.0 - 2.0 * f0);
  vec2 p0 = p - vel * (f0 - 0.5) * 2.6;
  vec2 p1 = p - vel * (f1 - 0.5) * 2.6 + 3.7;
  vec2 idle = vec2(0.011, 0.007) * uTime; // still water breathes in the wind
  vec4 a = mix(ripple(p0 * uScale * 0.085 + idle), ripple(p1 * uScale * 0.085 + idle), m);
  vec4 b = mix(ripple(p0 * uScale * 0.19 - idle), ripple(p1 * uScale * 0.19 - idle), m);
  vec4 c = ripple(p * uScale * 0.023 + idle * 0.3);
  // close to the water: wavelets a few metres long, carried at the current's own pace
  float near = uLines * (1.0 - smoothstep(2.0, 14.0, dist));
  vec2 dn = vel * 0.22;
  vec4 e = mix(ripple((p - dn * (f0 - 0.5)) * 2.3 + idle * 2.0), ripple((p - dn * (f1 - 0.5)) * 2.3 + 0.37 + idle * 2.0), m);
  vec4 g = ripple(mat2(0.8, -0.6, 0.6, 0.8) * p * 7.1 - idle * 5.0) * (1.0 - smoothstep(0.8, 5.0, dist));
  float fine = 1.0 - smoothstep(15.0, 90.0, dist);  // ripples settle into a calm sheet far away
  float calm = mix(0.35, 1.0, fine) * mix(0.55, 1.0, smoothstep(0.0, 0.35, length(vel)));
  vec2 slope = (a.xy * 0.3 * (1.0 - 0.75 * near) + b.xy * 0.25 * fine * (1.0 - 0.5 * near) + c.xy * 0.12 + (e.xy * 0.26 + g.xy * 0.18) * near) * uBump * calm;
  vec3 n = normalize(vec3(slope.x, 1.0, slope.y));
  float wave = a.w * 0.5 + b.w * 0.25 + c.w * 0.5; // 0..1.25

  vec3 V = normalize(cameraPosition - vWorld);
  float NdV = max(dot(n, V), 0.0);
  float fres = clamp(0.02 + 0.98 * pow(1.0 - NdV, 5.0), 0.0, uReflect);

  // Beer-Lambert: the bed (drawn beneath) is seen through the water's length along the line of sight
  float path = depth * uDepthScale * (1.0 + 0.6 * (1.0 - NdV));
  vec3 T = exp(-uAbsorb * path);
  vec3 body = uBody * (0.85 + 0.3 * max(dot(n, uSunDir), 0.0)) * mix(vec3(1.0), vec3(1.5, 1.35, 1.05), T);
  float sunlit = cloudLight(vWorld);
  body *= 0.4 + 0.6 * sunlit;
  float solid = 1.0 - dot(T, vec3(0.3, 0.5, 0.2));

  // the scene's own sky: the horizon's haze at grazing angles, the blue overhead
  vec3 R = reflect(-V, n);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, smoothstep(-0.02, 0.45, abs(R.y)));
  if (uMirrorOn > 0.0) {
    // what stands on the banks, and the sky behind it: broken up by the ripples, more so further along the
    // line of sight, and stretched down towards the eye as on real moving water
    vec4 mp = uMirrorM * vec4(vWorld, 1.0);
    vec2 muv = mp.xy / mp.w + vec2(n.x, n.z * 1.6) * mix(0.07, 0.022, smoothstep(3.0, 22.0, dist));
    vec3 seen = texture2D(uMirror, muv).rgb * 0.6 + texture2D(uMirror, muv + vec2(0.0, n.z * 0.05 + 0.004)).rgb * 0.4;
    sky = mix(sky, seen, uMirrorOn * (1.0 - smoothstep(4.0, 13.0, dist)));
    float glass = 0.07 + 0.93 * pow(1.0 - max(dot(normalize(vec3(n.x * 0.5, 1.0, n.z * 0.5)), V), 0.0), 4.0);
    fres = mix(fres, clamp(glass, 0.0, 0.72), uMirrorOn);
  }
  float alpha = solid * (1.0 - fres) + fres;
  vec3 col = (body * solid * (1.0 - fres) + sky * fres) / max(alpha, 1e-3);

  // sun: a broad sheen plus tight glitter on the ripple facets
  float sd = max(dot(R, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 60.0) * 0.35 + pow(sd, 900.0) * 6.0) * uGlint * sunlit * sunlit;

  // foam, broken up by the drifting ripples: lapping at the shore, and trailing from a bridge's boats
  float lace = smoothstep(0.52, 0.78, mix(a.w * 0.65 + b.w * 0.5, e.w * 0.8 + b.w * 0.35, near));
  float lap = mix(0.05, 0.02, uLines) + mix(0.025, 0.012, uLines) * sin(uTime * 0.8 + c.w * 9.0);
  float shore = (1.0 - smoothstep(lap * 0.4, lap + mix(0.05, 0.03, uLines), depth)) * smoothstep(0.0, 0.012, depth) * lace;
  float crest = smoothstep(1.1, 1.24, wave + 0.08 * b.w) * 0.5 * fine;
  float pier = 0.0;
  if (uBridge.z > 0.0) {
    vec2 d = p - uBridge.xy;
    vec2 q = abs(vec2(dot(d, uBridgeDir), dot(d, vec2(-uBridgeDir.y, uBridgeDir.x)))) - uBridge.zw;
    float bd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float lee = 0.5 + 0.5 * dot(normalize(d + 1e-4), normalize(vel + 1e-4));
    pier = (1.0 - smoothstep(0.0, mix(0.02, 0.22, lee * lee), max(bd, 0.0))) * lace * smoothstep(0.05, 0.3, length(vel));
  }
  float foam = clamp(shore * mix(0.8, 0.45, uLines) + crest + pier * mix(0.6, 0.3, near), 0.0, 1.0) * uFoam * mix(0.3, 1.0, fine) * (1.0 - 0.45 * near);

  // from high up: one pale, broken line of surf just off the bank, in place of the lace too fine to see
  float high = uLines * smoothstep(12.0, 45.0, cameraPosition.y);
  float l1c = 0.09 + 0.02 * sin(uTime * 0.7 + p.x * 0.21 + p.y * 0.17);
  float l1 = smoothstep(0.0, l1c, depth) * (1.0 - smoothstep(l1c, l1c + 0.12, depth));
  foam = clamp(foam + l1 * 0.3 * smoothstep(0.25, 0.7, c.w + 0.45 * a.w) * high, 0.0, 1.0);
  col = mix(col, vec3(0.90, 0.90, 0.86), foam);
  alpha = max(max(alpha, foam), 0.8 * uLines); // water right up to its edge: one clear line, no film over the land

  // operations map, carried across the water (canvas row 0 = north)
  vec2 tuv = vec2(vMapUv.x, 1.0 - vMapUv.y);
  vec4 zo = texture2D(uZones, tuv);
  col = mix(col, zo.rgb * 0.85, zo.a * 0.25);
  vec4 lo = texture2D(uFronts, tuv);
  lo.a *= mix(1.0, smoothstep(3.0, 13.0, dist), uLines); // as on land
  col = mix(col, lo.rgb, lo.a);
  alpha = max(alpha, lo.a);

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`

/** A one-texel current along the river's overall course, until (or without) a solved flow map. */
function uniformFlow(battle: Battle) {
  const r = battle.terrain.river
  const v = new THREE.Vector2(r[r.length - 1][0] - r[0][0], r[r.length - 1][1] - r[0][1]).normalize().multiplyScalar(0.5)
  const t = new THREE.DataTexture(new Uint8Array([128 + v.x * 127, 128 + v.y * 127, 0, 255]), 1, 1, THREE.RGBAFormat)
  t.needsUpdate = true
  return t
}

export function Water({ battle, height }: { battle: Battle; height: HeightFn }) {
  const [w, d] = battle.meta.mapSize
  const { geo, mat } = useMemo(() => {
    const dio = !!battle.terrain.dem
    // depth below the waterline, sampled from the terrain
    const N = dio ? 1024 : 512
    const depthScale = dio ? 0.18 : 1.1
    const dd = new Uint8Array(N * N * 4)
    const wl = battle.terrain.waterLevel
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N - 0.5) * w
        const z = ((j + 0.5) / N - 0.5) * d
        dd.set([Math.max(0, Math.min(1, (wl - height(x, z)) / depthScale)) * 255, 0, 0, 255], (j * N + i) * 4)
      }
    const depthTex = new THREE.DataTexture(dd, N, N, THREE.RGBAFormat)
    depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter
    depthTex.needsUpdate = true
    const bridge = battle.structures.find((s) => s.kind === 'bridge')
    const turn = THREE.MathUtils.degToRad(bridge?.rotation ?? 0)
    const mat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      fog: true,
      transparent: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uRipple: { value: null },
          uDepth: { value: null },
          uFlow: { value: null },
          uSize: { value: new THREE.Vector2(w, d) },
          uSunDir: { value: new THREE.Vector3(...SUN_POSITION).normalize() },
          uSunColor: { value: new THREE.Color('#fff0d6') },
          uBody: { value: new THREE.Color('#2f4a46') },
          // silt: red is lost first, green-blue last; the bed fades out about two thirds of the way down
          uAbsorb: { value: new THREE.Vector3(17, 11, 9).multiplyScalar(0.27 / depthScale) },
          uDepthScale: { value: depthScale },
          uSkyHorizon: { value: new THREE.Color(dio ? SKY_HORIZON : '#c8ccbe') },
          uSkyZenith: { value: new THREE.Color(dio ? SKY_ZENITH : '#8fa6ae') },
          uScale: { value: dio ? 3 : 1 },
          uBump: { value: dio ? 0.6 : 1 },
          uReflect: { value: dio ? 0.45 : 0.55 },
          uGlint: { value: dio ? 0.35 : 1 },
          uFoam: { value: dio ? 0.8 : 1 },
          uLines: { value: dio ? 1 : 0 },
          uBridge: { value: bridge ? new THREE.Vector4(bridge.pos[0], bridge.pos[1], battle.terrain.dem ? 0.09 : bridge.size[0] * 0.16, bridge.size[1] / 2) : new THREE.Vector4() },
          uBridgeDir: { value: new THREE.Vector2(Math.cos(turn), Math.sin(turn)) },
          uMirror: { value: null },
          uMirrorM: { value: new THREE.Matrix4() },
          uMirrorOn: { value: 0 },
          uZones: { value: null },
          uFronts: { value: null },
        },
      ]),
    })
    // textures must not go through UniformsUtils.merge (it clones them)
    mat.uniforms.uCloud = uCloud
    mat.uniforms.uRipple.value = rippleNormals()
    mat.uniforms.uDepth.value = depthTex
    mat.uniforms.uFlow.value = uniformFlow(battle)
    mat.uniforms.uZones.value = tacticalLayers().zones.tex
    mat.uniforms.uFronts.value = tacticalLayers().lines.tex
    const geo = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2)
    return { geo, mat }
  }, [w, d, battle, height])
  // the solved current, for battles whose river is traced
  useEffect(() => {
    if (!battle.terrain.imagery) return
    let live = true
    new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}terrain/${battle.terrain.dem}-flow.png`).then(
      (t) => {
        if (!live) return t.dispose()
        t.flipY = false // row 0 = north = v 0, as vMapUv
        t.colorSpace = THREE.NoColorSpace
        t.generateMipmaps = false
        t.minFilter = THREE.LinearFilter
        mat.uniforms.uFlow.value.dispose()
        mat.uniforms.uFlow.value = t
      },
      () => {}, // no flow map: the uniform current stays
    )
    return () => {
      live = false
    }
  }, [battle, mat])
  // traced land cover: the measured water colour, pulled towards a deep teal
  const land = useLandCover(battle)
  useEffect(() => {
    if (land) mat.uniforms.uBody.value.copy(land.water).multiplyScalar(0.55).lerp(new THREE.Color('#24535c'), 0.7)
  }, [land, mat])
  useEffect(
    () => () => {
      geo.dispose()
      for (const u of ['uRipple', 'uDepth', 'uFlow']) mat.uniforms[u].value.dispose()
      mat.dispose()
    },
    [geo, mat],
  )
  useFrame((_, dt) => {
    mat.uniforms.uTime.value += dt
  })
  useMirror(mat, battle.terrain.waterLevel, !!battle.terrain.dem)
  return <mesh geometry={geo} material={mat} position-y={battle.terrain.waterLevel} />
}

/**
 * The river as a mirror: near the ground, the scene is drawn once more from below the water at half size,
 * without shadows' own passes or anything see-through (the operations map's arrows, lines and labels are
 * drawn on the map, not standing in the world), and the water shader looks it up.
 */
function useMirror(mat: THREE.ShaderMaterial, wl: number, on: boolean) {
  const gl = useThree((s) => s.gl)
  const rt = useMemo(() => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 0 }), [])
  useEffect(() => () => rt.dispose(), [rt])
  const v = useMemo(() => ({ cam: new THREE.PerspectiveCamera(), dir: new THREE.Vector3(), up: new THREE.Vector3(), size: new THREE.Vector2(), plane: new THREE.Plane(), clip: new THREE.Vector4(), q: new THREE.Vector4(), bias: new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1) }), [])
  const hidden = useRef<THREE.Object3D[]>([])
  useFrame(({ camera, scene }) => {
    const over = camera.position.y - wl
    const k = on ? 1 - THREE.MathUtils.smoothstep(over, 14, 30) : 0
    mat.uniforms.uMirrorOn.value = k
    if (k <= 0 || over < 0.05) return
    gl.getDrawingBufferSize(v.size)
    const [w, h] = [Math.max(2, v.size.x >> 1), Math.max(2, v.size.y >> 1)]
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h)
    // the camera, turned over in the water's surface
    camera.updateMatrixWorld()
    const { cam } = v
    const main = camera as THREE.PerspectiveCamera
    camera.getWorldDirection(v.dir)
    v.up.set(0, 1, 0).applyQuaternion(camera.quaternion)
    cam.position.set(camera.position.x, 2 * wl - camera.position.y, camera.position.z)
    cam.up.set(v.up.x, -v.up.y, v.up.z).negate()
    cam.lookAt(cam.position.x + v.dir.x, cam.position.y - v.dir.y, cam.position.z + v.dir.z)
    cam.near = main.near
    cam.far = main.far
    cam.updateMatrixWorld()
    cam.projectionMatrix.copy(main.projectionMatrix)
    mat.uniforms.uMirrorM.value.copy(v.bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse)
    // cut away all that lies under the surface: the near plane is laid along the water
    v.plane.set(v.up.set(0, 1, 0), -wl + 0.002).applyMatrix4(cam.matrixWorldInverse)
    const P = cam.projectionMatrix.elements
    v.clip.set(v.plane.normal.x, v.plane.normal.y, v.plane.normal.z, v.plane.constant)
    v.q.set((Math.sign(v.clip.x) + P[8]) / P[0], (Math.sign(v.clip.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14])
    v.clip.multiplyScalar(2 / v.clip.dot(v.q))
    P[2] = v.clip.x
    P[6] = v.clip.y
    P[10] = v.clip.z + 1
    P[14] = v.clip.w
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    // nothing see-through
    const out = hidden.current
    out.length = 0
    scene.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if ((m && !Array.isArray(m) && m.transparent) || o.userData.mirrored === false) out.push(o)
    })
    for (const o of out) o.visible = false
    const [target, auto] = [gl.getRenderTarget(), gl.shadowMap.autoUpdate]
    gl.shadowMap.autoUpdate = false
    gl.setRenderTarget(rt)
    gl.clear()
    gl.render(scene, cam)
    gl.setRenderTarget(target)
    gl.shadowMap.autoUpdate = auto
    for (const o of out) o.visible = true
    mat.uniforms.uMirror.value = rt.texture
  })
}

/** Tileable ripple normal map from a sum of integer-frequency waves. */
function rippleNormals() {
  const S = 256
  const hgt = new Float32Array(S * S)
  // ~40 integer-frequency waves (tileable) with random directions and a 1/f falloff,
  // elongated across the flow so the ripples read as current rather than a pattern
  const waves: [number, number, number, number][] = []
  for (let i = 0; i < 40; i++) {
    const r = 2 + Math.floor((hash(i * 9.1) + 0.5) * 14)
    const a = (hash(i * 3.7) + 0.5) * Math.PI * 2
    const fx = Math.round(Math.cos(a) * r * 1.6)
    const fy = Math.round(Math.sin(a) * r * 0.7)
    if (!fx && !fy) continue
    waves.push([fx, fy, (hash(i * 5.3) + 0.5) * Math.PI * 2, 1 / Math.hypot(fx, fy)])
  }
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let h = 0
      for (const [fx, fy, ph, amp] of waves) h += amp * Math.sin(((fx * x + fy * y) / S) * Math.PI * 2 + ph)
      hgt[y * S + x] = h
    }
  let lo = Infinity
  let hi = -Infinity
  for (const v of hgt) {
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  const data = new Uint8Array(S * S * 4)
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = hgt[y * S + ((x + 1) % S)] - hgt[y * S + ((x - 1 + S) % S)]
      const dy = hgt[((y + 1) % S) * S + x] - hgt[((y - 1 + S) % S) * S + x]
      const n = new THREE.Vector3(-dx * 6, -dy * 6, 1).normalize()
      const i = (y * S + x) * 4
      data[i] = (n.x * 0.5 + 0.5) * 255
      data[i + 1] = (n.y * 0.5 + 0.5) * 255
      data[i + 2] = (n.z * 0.5 + 0.5) * 255
      data[i + 3] = ((hgt[y * S + x] - lo) / (hi - lo)) * 255 // wave height, for crest foam
    }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}
