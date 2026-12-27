import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { hash } from '../engine/formation'
import type { HeightFn } from '../engine/terrain'
import type { Battle } from '../schema/battle'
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
uniform sampler2D uZones; // operations map (tactical.ts): faction tint
uniform sampler2D uFronts; // and fronts / borders
varying vec3 vWorld;
varying vec2 vMapUv;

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
  float fine = 1.0 - smoothstep(15.0, 90.0, dist);  // ripples settle into a calm sheet far away
  float calm = mix(0.35, 1.0, fine) * mix(0.55, 1.0, smoothstep(0.0, 0.35, length(vel)));
  vec2 slope = (a.xy * 0.3 + b.xy * 0.25 * fine + c.xy * 0.12) * uBump * calm;
  vec3 n = normalize(vec3(slope.x, 1.0, slope.y));
  float wave = a.w * 0.5 + b.w * 0.25 + c.w * 0.5; // 0..1.25

  vec3 V = normalize(cameraPosition - vWorld);
  float NdV = max(dot(n, V), 0.0);
  float fres = clamp(0.02 + 0.98 * pow(1.0 - NdV, 5.0), 0.0, uReflect);

  // Beer-Lambert: the bed (drawn beneath) is seen through the water's length along the line of sight
  float path = depth * uDepthScale * (1.0 + 0.6 * (1.0 - NdV));
  vec3 T = exp(-uAbsorb * path);
  vec3 body = uBody * (0.85 + 0.3 * max(dot(n, uSunDir), 0.0)) * mix(vec3(1.0), vec3(1.5, 1.35, 1.05), T);
  float solid = 1.0 - dot(T, vec3(0.3, 0.5, 0.2));

  // the scene's own sky: the horizon's haze at grazing angles, the blue overhead
  vec3 R = reflect(-V, n);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, smoothstep(-0.02, 0.45, abs(R.y)));
  float alpha = solid * (1.0 - fres) + fres;
  vec3 col = (body * solid * (1.0 - fres) + sky * fres) / max(alpha, 1e-3);

  // sun: a broad sheen plus tight glitter on the ripple facets
  float sd = max(dot(R, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 60.0) * 0.35 + pow(sd, 900.0) * 6.0) * uGlint;

  // foam, broken up by the drifting ripples: lapping at the shore, and trailing from a bridge's boats
  float lace = smoothstep(0.52, 0.78, a.w * 0.65 + b.w * 0.5);
  float lap = 0.05 + 0.025 * sin(uTime * 0.8 + c.w * 9.0);
  float shore = (1.0 - smoothstep(lap * 0.4, lap + 0.05, depth)) * smoothstep(0.0, 0.012, depth) * lace;
  float crest = smoothstep(1.1, 1.24, wave + 0.08 * b.w) * 0.5 * fine;
  float pier = 0.0;
  if (uBridge.z > 0.0) {
    vec2 d = p - uBridge.xy;
    vec2 q = abs(vec2(dot(d, uBridgeDir), dot(d, vec2(-uBridgeDir.y, uBridgeDir.x)))) - uBridge.zw;
    float bd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float lee = 0.5 + 0.5 * dot(normalize(d + 1e-4), normalize(vel + 1e-4));
    pier = (1.0 - smoothstep(0.0, mix(0.05, 0.9, lee * lee), max(bd, 0.0))) * lace * smoothstep(0.05, 0.3, length(vel));
  }
  float foam = clamp(shore * 0.8 + crest + pier * 0.6, 0.0, 1.0) * uFoam * mix(0.3, 1.0, fine);

  // map-painting style, from high up: two white wave lines that follow the shore, breathing in and out
  float high = uLines * smoothstep(12.0, 45.0, cameraPosition.y);
  float l1c = 0.07 + 0.025 * sin(uTime * 0.7 + p.x * 0.21 + p.y * 0.17);
  float l2c = 0.24 + 0.04 * sin(uTime * 0.45 - p.x * 0.13 + p.y * 0.19);
  float l1 = smoothstep(l1c - 0.03, l1c, depth) * (1.0 - smoothstep(l1c, l1c + 0.03, depth));
  float l2 = smoothstep(l2c - 0.035, l2c, depth) * (1.0 - smoothstep(l2c, l2c + 0.035, depth));
  foam = clamp(foam + (l1 + l2 * 0.6) * smoothstep(0.1, 0.45, c.w + 0.45 * a.w) * high, 0.0, 1.0);
  col = mix(col, vec3(0.90, 0.90, 0.86), foam);
  alpha = max(alpha, foam);

  // operations map, carried across the water (canvas row 0 = north)
  vec2 tuv = vec2(vMapUv.x, 1.0 - vMapUv.y);
  vec4 zo = texture2D(uZones, tuv);
  col = mix(col, zo.rgb * 0.85, zo.a * 0.25);
  vec4 lo = texture2D(uFronts, tuv);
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
    const depthScale = dio ? 0.27 : 1.1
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
          uBridge: { value: bridge ? new THREE.Vector4(bridge.pos[0], bridge.pos[1], bridge.size[0] * 0.16, bridge.size[1] / 2) : new THREE.Vector4() },
          uBridgeDir: { value: new THREE.Vector2(Math.cos(turn), Math.sin(turn)) },
          uZones: { value: null },
          uFronts: { value: null },
        },
      ]),
    })
    // textures must not go through UniformsUtils.merge (it clones them)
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
  return <mesh geometry={geo} material={mat} position-y={battle.terrain.waterLevel} />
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
