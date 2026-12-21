import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'
import { distToPolyline, fbm, RELIEF_X, riverPath, type HeightFn } from '../engine/terrain'
import { hash } from '../engine/formation'
import { pbr, worldBox } from './textures'
import { ModelOr, useModelManifest, type Instance } from './InstancedModel'
import { coverAt, useLandCover, useSatellite, type LandCover } from './landcover'
import { tacticalLayers } from './tactical'
import { useViewer } from '../state/store'

/* ------------------------------------------------------------------ */
/* Terrain: PBR splatting — grass and rock/earth sets (colour, normal,  */
/* roughness) blended per vertex by slope, height and fBm; the old      */
/* palette survives as a gentle hue tint                               */
/* ------------------------------------------------------------------ */

const SAND = new THREE.Color('#8c7d63') // wet mud and silt on the river banks
const FIELD = new THREE.Color('#a3a56e')
const GRASS = new THREE.Color('#7f925a')
const FOREST_FLOOR = new THREE.Color('#6f7a50')
const ROCK = new THREE.Color('#827b6e')
const EARTH = new THREE.Color('#8f7a5a')

export function Terrain({ battle, height }: { battle: Battle; height: HeightFn }) {
  const real = !!battle.terrain.dem
  const geom = useMemo(() => {
    const [w, d] = battle.meta.mapSize
    // real relief: metres/100 × RELIEF_X, so the height bands scale with it
    const V = real ? 0.1 * RELIEF_X : 1 // vertical: band heights
    const S = real ? 0.9 : 1 // slope thresholds
    const g = new THREE.PlaneGeometry(w, d, real ? 520 : 240, real ? 520 : 240)
    g.rotateX(-Math.PI / 2)
    const pos = g.attributes.position
    for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)))
    g.computeVertexNormals()
    const nrm = g.attributes.normal
    const colors = new Float32Array(pos.count * 3)
    const splat = new Float32Array(pos.count) // 0 = grass set, 1 = rock/earth set
    const c = new THREE.Color()
    const white = new THREE.Color(1, 1, 1)
    const wl = battle.terrain.waterLevel
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const rel = pos.getY(i) - wl
      const slope = 1 - nrm.getY(i) // 0 flat .. 1 vertical
      const n1 = fbm(x * 0.045, z * 0.045)
      const n2 = fbm(x * 0.21 + 7, z * 0.21 - 3, 3)
      const sandTop = real ? 0.14 : 0.45
      // base by height: banks -> fields -> grass -> wooded hills
      if (rel < sandTop) c.copy(SAND)
      else if (rel < 2.2 * V) c.copy(FIELD).lerp(GRASS, THREE.MathUtils.clamp(0.5 + n1, 0, 1))
      else c.copy(GRASS).lerp(FOREST_FLOOR, THREE.MathUtils.clamp((rel - 2.2 * V) / (6 * V) + n1 * 0.5, 0, 1))
      // patches of bare earth in the fields, rock on steep ground
      if (rel >= sandTop && rel < 2.2 * V && n2 > 0.22) c.lerp(EARTH, Math.min(1, (n2 - 0.22) * 3) * 0.6)
      c.lerp(ROCK, THREE.MathUtils.smoothstep(slope, 0.12 * S, 0.32 * S))
      c.offsetHSL(0, 0, n2 * 0.05)
      // the textures carry the brightness; the palette only tints the hue (normalised to ~1)
      const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b
      c.multiplyScalar(0.95 / Math.max(lum, 0.05)).lerp(white, 0.2)
      colors.set([c.r, c.g, c.b], i * 3)
      const bank = rel < sandTop ? 0.9 : 0
      const earth = rel >= sandTop && rel < 2.2 * V && n2 > 0.22 ? Math.min(1, (n2 - 0.22) * 3) * 0.55 : 0
      splat[i] = Math.min(1, Math.max(bank, earth, THREE.MathUtils.smoothstep(slope, 0.1 * S, 0.28 * S)))
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    g.setAttribute('splat', new THREE.BufferAttribute(splat, 1))
    return g
  }, [battle, height])

  // world-space tiling: one texture repeat per ~2.6 units (260 m) with a DEM, a second, larger-scale sample hides the repeat.
  // With traced land cover the colour comes from the satellite trace and the textures add only detail.
  const land = useLandCover(battle)
  const material = useMemo(() => splatMaterial(battle.meta.mapSize[0] / (real ? 2.6 : 7), land ?? null, battle.terrain.waterLevel), [battle, real, land])
  // base map: painted (0), shaded relief (1), modern satellite (2, loaded on first use)
  const baseMap = useViewer((s) => s.baseMap)
  const sat = useSatellite(battle, baseMap === 'satellite')
  useEffect(() => {
    const u = material.userData.layer as { uLayer: { value: number }; satMap: { value: THREE.Texture | null } }
    u.satMap.value = sat
    u.uLayer.value = baseMap === 'relief' ? 1 : baseMap === 'satellite' && sat ? 2 : 0
  }, [material, baseMap, sat])
  if (land === undefined) return <Water battle={battle} height={height} /> // land cover still loading
  return (
    <>
      <mesh geometry={geom} material={material} receiveShadow />
      <Water battle={battle} height={height} />
    </>
  )
}

/**
 * Standard material whose map/normal/roughness lookups blend two PBR sets by a `splat` attribute.
 * With `land` (traced satellite cover) the ground colour is the trace's tint map, and the PBR
 * textures contribute only their brightness detail (normalised by their mean), so fields, woods
 * and banks keep the real landscape's colours while reading as textured ground up close.
 */
function splatMaterial(repeat: number, land: LandCover | null, waterLevel: number) {
  const grass = pbr('grass_ground', repeat)
  const rock = pbr('aerial_ground_rock', repeat)
  const m = new THREE.MeshStandardMaterial({ vertexColors: !land, ...grass, roughness: 1, metalness: 0 })
  m.normalScale.set(0.9, 0.9)
  if (land) m.defines = { ...m.defines, USE_LAND: '' } // keep STANDARD
  // live uniforms (shared objects, so the compiled shader sees later changes)
  const layer = { uLayer: { value: 0 }, satMap: { value: null as THREE.Texture | null } }
  m.userData.layer = layer
  const tac = tacticalLayers()
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLayer = layer.uLayer
    sh.uniforms.satMap = layer.satMap
    sh.uniforms.zonesMap = { value: tac.zones.tex }
    sh.uniforms.linesMap = { value: tac.lines.tex }
    sh.uniforms.uWl = { value: waterLevel }
    sh.uniforms.rockMap = { value: rock.map }
    sh.uniforms.rockNormal = { value: rock.normalMap }
    sh.uniforms.rockRough = { value: rock.roughnessMap }
    sh.uniforms.tintMap = { value: land?.tint ?? null }
    sh.uniforms.coverMap = { value: land?.cover ?? null }
    sh.uniforms.uLandHalf = { value: land?.half ?? 1 }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float splat;\nvarying float vSplat;\nvarying vec2 vLandUv;\nvarying float vRel;\nvarying vec3 vWN;\nuniform float uLandHalf;\nuniform float uWl;')
      // land uv: x east, z south; the image's row 0 (north, -z) is at v = 1. (The terrain mesh sits at the origin.)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;\nvRel = position.y - uWl;\nvWN = normal;\nvLandUv = vec2((position.x + uLandHalf) / (2.0 * uLandHalf), 1.0 - (position.z + uLandHalf) / (2.0 * uLandHalf));')
    // the chunks below are still #include lines at this point: expand them so their code can be patched
    for (const c of ['map_fragment', 'roughnessmap_fragment', 'normal_fragment_maps'] as const)
      sh.fragmentShader = sh.fragmentShader.replace(`#include <${c}>`, THREE.ShaderChunk[c])
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D rockMap;\nuniform sampler2D rockNormal;\nuniform sampler2D rockRough;\nuniform sampler2D tintMap;\nuniform sampler2D coverMap;\nuniform sampler2D satMap;\nuniform sampler2D zonesMap;\nuniform sampler2D linesMap;\nuniform float uLayer;\nvarying float vSplat;\nvarying vec2 vLandUv;\nvarying float vRel;\nvarying vec3 vWN;')
      .replace(
        '#include <map_pars_fragment>',
        `#include <map_pars_fragment>
        // anti-tiling: each set is read at its own scale and at a rotated, ~3.4x larger scale, and the two
        // are blended by a slow sine field, so no repeat lines up across the map
        vec2 farUv(vec2 uv) { return mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.29 + vec2(0.37, 0.11); }
        float macroMix(vec2 uv) { return 0.5 + 0.35 * sin(uv.x * 0.41 + 1.3 * sin(uv.y * 0.23)) * sin(uv.y * 0.37 + 0.7); }
        vec4 tex2(sampler2D t, vec2 uv) { return mix(texture2D(t, uv), texture2D(t, farUv(uv)), macroMix(uv)); }`,
      )
      .replace(
        'vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
        `vec4 sampledDiffuseColor = mix( tex2( map, vMapUv ), tex2( rockMap, vMapUv ), vSplat );
        #ifdef USE_LAND
          // the textures' mean linear luminance: grass 0.122, rock 0.158 (measured from the 1k diffuse maps)
          float detail = clamp(dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / mix(0.122, 0.158, vSplat), 0.35, 2.0);
          vec3 cover = texture2D(coverMap, vLandUv).rgb;
          vec3 tint = texture2D(tintMap, vLandUv).rgb;
          // our own ground palette (linear), placed by the traced cover: crops -> lush grass by greenness,
          // forest floor under woods, earth on steep ground; the satellite adds only patchwork brightness
          // and a light hue nudge, so the ground reads as material, not as a photo
          const vec3 CROP = vec3(0.366, 0.347, 0.091);   // #a39f55 ripening crops
          const vec3 GRASS = vec3(0.156, 0.262, 0.042);  // #6e8c3a lush grass
          const vec3 EARTH = vec3(0.258, 0.165, 0.080);  // #8b7150 earth
          const vec3 WOODS = vec3(0.048, 0.085, 0.021);  // #3e5228 forest floor
          vec3 ground = mix(CROP, GRASS, smoothstep(0.25, 0.85, cover.g));
          ground = mix(ground, WOODS, smoothstep(0.1, 0.7, cover.r));
          ground = mix(ground, EARTH, vSplat * 0.8);
          float patchwork = clamp(dot(tint, vec3(0.2126, 0.7152, 0.0722)) / 0.17, 0.7, 1.35);
          ground = mix(ground * patchwork, tint, 0.15);
          // painted-map contrast: higher ground turns grey-brown (bare ridges, scrub), colours a touch richer
          float relM = vRel * 33.3; // metres above the river (relief is exaggerated x3)
          ground = mix(ground, vec3(0.20, 0.165, 0.115), smoothstep(55.0, 170.0, relM) * 0.5 * (1.0 - 0.55 * smoothstep(0.2, 0.7, cover.r)));
          float gl = dot(ground, vec3(0.2126, 0.7152, 0.0722));
          ground = max(mix(vec3(gl), ground, 1.2), 0.0);
          float det = 0.9;
          if (uLayer > 0.5 && uLayer < 1.5) {
            // shaded relief: hypsometric tints (deep green lowland -> yellow-green -> tan -> grey rock)
            // under a strong north-west hillshade, like a printed relief map
            vec3 hyp = mix(vec3(0.055, 0.17, 0.035), vec3(0.20, 0.30, 0.06), smoothstep(5.0, 60.0, relM));
            hyp = mix(hyp, vec3(0.34, 0.27, 0.14), smoothstep(60.0, 180.0, relM));
            hyp = mix(hyp, vec3(0.50, 0.47, 0.42), smoothstep(180.0, 380.0, relM));
            float shade = clamp(0.3 + 1.05 * dot(normalize(vWN), normalize(vec3(-1.0, 1.25, -1.0))), 0.22, 1.45);
            ground = hyp * shade;
            det = 0.3;
          } else if (uLayer > 1.5) {
            ground = texture2D(satMap, vLandUv).rgb; // today: the 2016 image as it is
            det = 0.25;
          }
          // operations map: faction zones tint the ground (still lit, so the relief reads through)
          vec4 zo = texture2D(zonesMap, vLandUv);
          ground = mix(ground, zo.rgb * 0.85, zo.a);
          sampledDiffuseColor.rgb = ground * mix(1.0, detail, det);
        #endif`,
      )
      .replace(
        '#include <opaque_fragment>',
        `#ifdef USE_LAND
          // fronts and zone borders: laid over the lit ground, crisp like ink on a map
          vec4 lo = texture2D(linesMap, vLandUv);
          outgoingLight = mix(outgoingLight, lo.rgb, lo.a);
        #endif
        #include <opaque_fragment>`,
      )
      .replace(
        'vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );',
        'vec4 texelRoughness = mix( tex2( roughnessMap, vRoughnessMapUv ), tex2( rockRough, vRoughnessMapUv ), vSplat );',
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec3 mapN = mix( tex2( normalMap, vNormalMapUv ).xyz, tex2( rockNormal, vNormalMapUv ).xyz, vSplat ) * 2.0 - 1.0;',
      )
  }
  return m
}

/* ------------------------------------------------------------------ */
/* Water: low roughness, sky reflections, drifting ripple normals       */
/* ------------------------------------------------------------------ */

/** Sun direction shared by the key light and the water's specular glint (see BattleView). */
export const SUN_POSITION: [number, number, number] = [-130, 98, 130] // ~28° golden-hour elevation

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
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyZenith;
uniform vec2 uFlow;
uniform float uScale;   // ripple frequency (diorama: fine, dense ripples)
uniform float uBump;    // ripple normal strength
uniform float uReflect; // cap on sky reflection
uniform float uGlint;   // sun glitter strength
uniform float uFoam;
uniform float uEdgeAlpha;
uniform float uLines;   // painted-map wave lines following the shore
uniform sampler2D uZones; // operations map (tactical.ts): faction tint
uniform sampler2D uFronts; // and fronts / borders
varying vec3 vWorld;
varying vec2 vMapUv;

vec4 ripple(vec2 p) { vec4 t = texture2D(uRipple, p); return vec4(t.xyz * 2.0 - 1.0, t.a); }

void main() {
  #include <logdepthbuf_fragment>
  vec2 p = vWorld.xz;
  // three octaves drifting downstream at different speeds and angles
  vec4 a = ripple(p * uScale * 0.085 + uFlow * uTime * 0.020);
  vec4 b = ripple(p * uScale * 0.19 + vec2(-uFlow.y, uFlow.x) * uTime * 0.013 + uFlow * uTime * 0.03);
  vec4 c = ripple(p * uScale * 0.023 - uFlow * uTime * 0.006);
  vec3 n = normalize(vec3((a.x * 0.3 + b.x * 0.2 + c.x * 0.45) * uBump, 1.0, (a.y * 0.3 + b.y * 0.2 + c.y * 0.45) * uBump));
  float wave = a.w * 0.5 + b.w * 0.25 + c.w * 0.5; // 0..1.25

  float depth = texture2D(uDepth, vMapUv).r; // 0 at the waterline .. 1 deep
  vec3 V = normalize(cameraPosition - vWorld);
  float NdV = max(dot(n, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);

  // body colour: lighter, siltier shallows; deeper water darker and greener
  vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 0.85, depth));
  body *= 0.82 + 0.3 * max(dot(n, uSunDir), 0.0);
  body += uShallow * 0.18 * smoothstep(0.55, 1.0, wave); // light through crests

  // sky reflection: horizon haze at grazing angles, zenith overhead
  vec3 R = reflect(-V, n);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, smoothstep(0.0, 0.55, R.y));
  vec3 col = mix(body, sky, clamp(fres * 0.7, 0.0, uReflect));

  // sun: a broad sheen plus tight glitter on the ripple facets
  float sd = max(dot(R, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 60.0) * 0.35 + pow(sd, 900.0) * 6.0) * uGlint;

  // foam: whitecaps on the highest crests, and a broken line along the shore
  float crest = smoothstep(1.1, 1.24, wave + 0.08 * b.w) * 0.6;
  float shore = (1.0 - smoothstep(0.0, 0.05, depth)) * smoothstep(0.5, 0.8, a.w + 0.3 * b.w) * smoothstep(0.0, 0.015, depth);
  // map-painting style: two crisp white wave lines that follow the shore, breathing in and out
  float l1c = 0.07 + 0.025 * sin(uTime * 0.7 + p.x * 0.21 + p.y * 0.17);
  float l2c = 0.24 + 0.04 * sin(uTime * 0.45 - p.x * 0.13 + p.y * 0.19);
  float l1 = smoothstep(l1c - 0.03, l1c, depth) * (1.0 - smoothstep(l1c, l1c + 0.03, depth));
  float l2 = smoothstep(l2c - 0.035, l2c, depth) * (1.0 - smoothstep(l2c, l2c + 0.035, depth));
  float lines = (l1 + l2 * 0.5) * smoothstep(0.2, 0.55, c.w + 0.45 * a.w) * uLines;
  float foam = clamp(crest + shore * 0.7, 0.0, 1.0) * uFoam + lines;
  col = mix(col, vec3(0.93, 0.93, 0.89), foam);

  // operations map, carried across the water (canvas row 0 = north)
  vec2 tuv = vec2(vMapUv.x, 1.0 - vMapUv.y);
  vec4 zo = texture2D(uZones, tuv);
  col = mix(col, zo.rgb * 0.85, zo.a * 0.25);
  vec4 lo = texture2D(uFronts, tuv);
  col = mix(col, lo.rgb, lo.a);

  // soft shoreline: a little translucent at the edge so the muddy bank shows through
  gl_FragColor = vec4(col, mix(uEdgeAlpha, 1.0, smoothstep(0.0, 0.35, depth)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`

function Water({ battle, height }: { battle: Battle; height: HeightFn }) {
  const [w, d] = battle.meta.mapSize
  const { geo, mat } = useMemo(() => {
    // depth below the waterline, sampled from the terrain, drives shallows and shore foam
    const N = battle.terrain.dem ? 1024 : 512
    const dd = new Uint8Array(N * N * 4)
    const wl = battle.terrain.waterLevel
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N - 0.5) * w
        const z = ((j + 0.5) / N - 0.5) * d
        const v = Math.max(0, Math.min(1, (wl - height(x, z)) / (battle.terrain.dem ? 0.27 : 1.1)))
        dd.set([v * 255, 0, 0, 255], (j * N + i) * 4)
      }
    const depthTex = new THREE.DataTexture(dd, N, N, THREE.RGBAFormat)
    depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter
    depthTex.needsUpdate = true
    // flow direction: along the river's overall course
    const r = battle.terrain.river
    const flow = new THREE.Vector2(r[r.length - 1][0] - r[0][0], r[r.length - 1][1] - r[0][1]).normalize()
    const dio = !!battle.terrain.dem
    const mat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      fog: true,
      transparent: dio,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uRipple: { value: null },
          uDepth: { value: null },
          uSize: { value: new THREE.Vector2(w, d) },
          uSunDir: { value: new THREE.Vector3(...SUN_POSITION).normalize() },
          uSunColor: { value: new THREE.Color('#fff0d6') },
          // with a DEM: a deep, slightly turbid teal-brown river, fine ripples, a clamped sky reflection
          uDeep: { value: new THREE.Color(dio ? '#2a4448' : '#2f4a46') },
          uShallow: { value: new THREE.Color(dio ? '#5b6a5a' : '#6a8073') },
          uSkyHorizon: { value: new THREE.Color(dio ? '#b9b8a6' : '#c8ccbe') },
          uSkyZenith: { value: new THREE.Color(dio ? '#7e959b' : '#8fa6ae') },
          uFlow: { value: flow },
          uScale: { value: dio ? 3 : 1 },
          uBump: { value: dio ? 0.6 : 1 },
          uReflect: { value: dio ? 0.3 : 0.55 },
          uGlint: { value: dio ? 0.35 : 1 },
          uFoam: { value: dio ? 0.35 : 1 },
          uEdgeAlpha: { value: dio ? 0.6 : 1 },
          uLines: { value: dio ? 0.85 : 0 },
          uZones: { value: null },
          uFronts: { value: null },
        },
      ]),
    })
    // textures must not go through UniformsUtils.merge (it clones them)
    mat.uniforms.uRipple.value = rippleNormals()
    mat.uniforms.uDepth.value = depthTex
    mat.uniforms.uZones.value = tacticalLayers().zones.tex
    mat.uniforms.uFronts.value = tacticalLayers().lines.tex
    const geo = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2)
    return { geo, mat }
  }, [w, d, battle, height])
  // traced land cover: the measured water colour, pulled towards the clear blue of a painted map
  const land = useLandCover(battle)
  useEffect(() => {
    if (!land) return
    mat.uniforms.uShallow.value.copy(land.water).multiplyScalar(1.1).lerp(new THREE.Color('#5d9fb0'), 0.65)
    mat.uniforms.uDeep.value.copy(land.water).multiplyScalar(0.6).lerp(new THREE.Color('#1c4f6e'), 0.7)
  }, [land, mat])
  useEffect(() => () => {
    geo.dispose()
    mat.uniforms.uRipple.value.dispose()
    mat.uniforms.uDepth.value.dispose()
    mat.dispose()
  }, [geo, mat])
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

/* ------------------------------------------------------------------ */
/* Forest: instanced two-tier conifers on the hills, away from action  */
/* ------------------------------------------------------------------ */

/** Tree models from the pipeline, used in place of tree_pine / the procedural trees when listed in the manifest. */
const TREE_VARIANTS = ['tree_pine_q2', 'tree_pine_q3', 'tree_broad_q1', 'tree_broad_q10']

export function Forest({ battle, height }: { battle: Battle; height: HeightFn }) {
  const lower = useRef<THREE.InstancedMesh>(null!)
  const upper = useRef<THREE.InstancedMesh>(null!)
  const dio = !!battle.terrain.dem
  const land = useLandCover(battle)
  const trees = useMemo(() => {
    if (land === undefined) return []
    const [w, d] = battle.meta.mapSize
    const wl = battle.terrain.waterLevel
    const half = battle.terrain.riverWidth / 2
    const river = riverPath(battle)
    // keep clear: rivers and banks, structures (and the ground a siege ring needs), routes, armies
    // true scale: many small trees (10–20 m); the old map: few big ones
    const real = !!battle.terrain.dem
    const e = detailScale(battle)
    const V = real ? 0.1 * RELIEF_X : 1
    const keepOut: [number, number, number][] = []
    for (const s of battle.structures) keepOut.push([s.pos[0], s.pos[1], Math.hypot(s.size[0], s.size[1]) / 2 + (s.kind === 'city' ? (real ? 2.5 : 14) : real ? 1.2 : 6)])
    for (const p of battle.phases) for (const u of p.units) keepOut.push([u.pos[0], u.pos[1], real ? 3 : 9])
    const out: [number, number, number, number, number][] = [] // x, y, z, scale, pine-ness (0 plain .. 1 hills)
    const want = real ? 2200 : 1800
    const bank = real ? 2.6 : 9
    for (let i = 0; i < want * (land ? 14 : 6) && out.length < want; i++) {
      const x = (hash(i * 1.37 + 0.11) * 0.96) * w
      const z = (hash(i * 2.91 + 5.3) * 0.96) * d
      if (!land && distToPolyline(x, z, river) < half + bank) continue // (traced cover marks the real river)
      if (keepOut.some(([kx, kz, r]) => (x - kx) ** 2 + (z - kz) ** 2 < r * r)) continue
      if (battle.supplyRoutes.some((r) => r.kind !== 'river' && distToPolyline(x, z, r.path) < (real ? 0.8 : 3))) continue
      const h = height(x, z)
      const rel = h - wl
      if (real && rel < 0.15) continue // shoals and flood plain
      // traced land cover: trees where the satellite shows woods, plus a few field-edge trees on the plain;
      // otherwise woods favour the hills and form clumps (fBm), with sparse trees on the plain
      const cov = land ? coverAt(land, x, z) : null
      if (cov && cov[2] > 0.3) continue // open water
      const clump = fbm(x * 0.06 + 11, z * 0.06 - 4)
      const p = cov
        ? cov[0] * 1.1 + 0.025
        : THREE.MathUtils.clamp((rel - 1.5 * V) / (5 * V), 0, 1) * 0.85 + Math.max(0, clump) * 0.9 - (real ? 0.3 : 0.15)
      if (hash(i * 9.1 + 2.2) + 0.5 > p) continue
      out.push([x, h, z, (0.7 + (hash(i * 4.3) + 0.5) * 0.7) * e, THREE.MathUtils.clamp((rel - 1.0 * V) / (4 * V), 0.15, 0.9)])
    }
    return out
  }, [battle, height, land])

  useLayoutEffect(() => {
    if (!lower.current || !upper.current) return // the pipeline's tree model is drawn instead
    const m = new THREE.Matrix4()
    const c = new THREE.Color()
    trees.forEach(([x, y, z, s], i) => {
      m.makeRotationY((hash(i * 6.1) + 0.5) * Math.PI * 2).scale(new THREE.Vector3(s, s * (0.9 + hash(i * 3.3) * 0.25), s)).setPosition(x, y, z)
      lower.current.setMatrixAt(i, m)
      upper.current.setMatrixAt(i, m)
      c.set(dio ? '#5a4632' : '#3f5a3a').offsetHSL(hash(i * 1.9) * 0.02, 0, hash(i * 7.1) * 0.05)
      lower.current.setColorAt(i, c)
      c.set(dio ? (hash(i * 2.3) > 0.15 ? '#5b6f3e' : '#3f5a3c') : '#58734a').offsetHSL(hash(i * 8.3) * 0.03, 0, hash(i * 5.7) * 0.06)
      upper.current.setColorAt(i, c)
    })
    for (const r of [lower, upper]) {
      r.current.instanceMatrix.needsUpdate = true
      if (r.current.instanceColor) r.current.instanceColor.needsUpdate = true
      r.current.computeBoundingSphere()
    }
  }, [trees, dio])

  // with a DEM: broadleaf trees (a trunk and a faceted round crown, olive to pine green); otherwise two-tier conifers
  const lowerGeo = useMemo(() => (dio ? new THREE.CylinderGeometry(0.12, 0.16, 1.2, 6).translate(0, 0.6, 0) : new THREE.ConeGeometry(0.95, 1.8, 7).translate(0, 1.15, 0)), [dio])
  const upperGeo = useMemo(() => (dio ? new THREE.IcosahedronGeometry(0.95, 1).scale(1, 1.1, 1).translate(0, 1.75, 0) : new THREE.ConeGeometry(0.62, 1.4, 7).translate(0, 2.2, 0)), [dio])
  // a pipeline pine (tree_pine.glb) when there is one: same places and sizes (the procedural tree
  // is ~2.8 units tall at scale 1), random turn, a slight olive-to-pine tint per tree
  const modelTrees = useCallback(
    (info: { height: number }): Instance[] =>
      trees.map(([x, y, z, s], i) => ({
        x,
        y,
        z,
        rot: (hash(i * 6.1) + 0.5) * Math.PI * 2,
        scale: (s * 2.8) / info.height,
        tint: new THREE.Color(1, 1, 1).lerp(new THREE.Color(hash(i * 2.3) > 0.15 ? '#c9d6a8' : '#a9c2a0'), 0.5).offsetHSL(0, 0, hash(i * 5.7) * 0.05),
      })),
    [trees],
  )
  // Quaternius CC0 trees (pipeline/import_vendor.py) when present: pines on the hills, broadleaf on the plain
  const manifest = useModelManifest()
  const variants = useMemo(() => (manifest ? TREE_VARIANTS.filter((n) => manifest[n]) : []), [manifest])
  const variantTrees = useMemo(() => {
    if (!variants.length) return []
    const pines = variants.filter((n) => n.startsWith('tree_pine'))
    const broads = variants.filter((n) => !n.startsWith('tree_pine'))
    const byName = new Map<string, number[]>(variants.map((n) => [n, []]))
    trees.forEach(([, , , , pine], i) => {
      const wantPine = hash(i * 3.7) + 0.5 < pine
      const pool = (wantPine && pines.length) || !broads.length ? pines : broads
      byName.get(pool[Math.floor((hash(i * 5.3) + 0.5) * pool.length) % pool.length])!.push(i)
    })
    return variants.map((name) => ({
      name,
      instances: (info: { height: number }): Instance[] =>
        byName.get(name)!.map((i) => {
          const [x, y, z, s] = trees[i]
          return {
            x,
            y,
            z,
            rot: (hash(i * 6.1) + 0.5) * Math.PI * 2,
            scale: ((s * 2.8) / info.height) * (name.startsWith('tree_pine') ? 1.25 : 1),
            // pines keep their texture; the pale broadleaf texture is deepened to a summer olive green
            tint: name.startsWith('tree_pine')
              ? new THREE.Color(hash(i * 2.3) > 0.15 ? '#8fa070' : '#7d9468').offsetHSL(hash(i * 8.3) * 0.02, 0, hash(i * 5.7) * 0.05)
              : new THREE.Color(hash(i * 2.3) > 0.2 ? '#7f9658' : '#6c8a55').offsetHSL(hash(i * 8.3) * 0.02, 0, hash(i * 5.7) * 0.05),
          }
        }),
    }))
  }, [variants, trees])
  if (land === undefined) return null // waiting for the land cover that places the trees
  if (variants.length) return <>{variantTrees.map((v) => <ModelOr key={v.name} name={v.name} instances={v.instances} fallback={null} />)}</>
  return (
    <ModelOr
      name="tree_pine"
      instances={modelTrees}
      fallback={
        <>
          <instancedMesh ref={lower} args={[lowerGeo, undefined, trees.length]} castShadow receiveShadow>
            <meshStandardMaterial roughness={0.9} flatShading />
          </instancedMesh>
          <instancedMesh ref={upper} args={[upperGeo, undefined, trees.length]} castShadow>
            <meshStandardMaterial roughness={0.9} flatShading />
          </instancedMesh>
        </>
      }
    />
  )
}

/* ------------------------------------------------------------------ */
/* Structures                                                          */
/* ------------------------------------------------------------------ */

const WALL = '#b7b0a2' // tint over the greyscale brick texture (Song grey brick)
const ROOF = '#5d5a56' // tint over the greyscale tile texture (dark grey Song tile)
const BRICK_TILE = 1.6 // world units per brick texture repeat

/** Shared PBR materials for masonry and roofs. */
function useMasonry() {
  return useMemo(() => {
    const brick = new THREE.MeshStandardMaterial({ ...pbr('brick_wall_02'), color: WALL, roughness: 1 })
    const tile = new THREE.MeshStandardMaterial({ ...pbr('ceramic_roof_01', 1.5), color: ROOF, roughness: 1, flatShading: true })
    return { brick, tile }
  }, [])
}
const PLASTER = '#c9bea6' // lime plaster, weathered

export function Structures({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase | undefined }) {
  const { l } = useT()
  const removed = new Set(phase?.structuresRemoved ?? [])
  const banners = useViewer((st) => st.showLabels) // castle banners (Counters) replace the plain names
  return (
    <>
      {battle.structures.map((s) => {
        if (removed.has(s.id)) return null
        const y = Math.max(height(s.pos[0], s.pos[1]), battle.terrain.waterLevel)
        return (
          <group key={s.id} position={[s.pos[0], y, s.pos[1]]} rotation-y={(-s.rotation * Math.PI) / 180}>
            {s.kind === 'city' && <City w={s.size[0]} d={s.size[1]} seed={s.id.length * 7.3} outline={s.outline as P2[] | undefined} gateSpec={s.gates as GateSpec[] | undefined} walls={s.walls as P2[][]} e={detailScale(battle)} />}
            {s.kind === 'fort' && <Fort w={s.size[0]} d={s.size[1]} e={detailScale(battle)} />}
            {s.kind === 'bridge' && <Bridge w={s.size[0]} d={s.size[1]} e={detailScale(battle)} stakes={s.barrier} />}
            {s.kind !== 'bridge' && !banners && (
              <Html
                position={s.kind === 'city' ? [0, 2.2, 0] : [0, 0.5, s.size[1] / 2 + 3.2]}
                center
                className={`map-label${s.kind === 'city' ? ' city' : ''}`}
                zIndexRange={[10, 0]}
              >
                {l(s.name)}
              </Html>
            )}
          </group>
        )
      })}
    </>
  )
}

/** A walled city: wall circuit with crenellated top, corner towers, gatehouses with barbicans
 *  (甕城), a cross of main streets and instanced tiled-roof houses in the blocks between. */
/** City wall height in map units at the old exaggerated scale; real-relief battles use it × DETAIL_REAL. */
export const CITY_WALL_H = 1.6
/** DEM battles: buildings, trees and figures at a heroic RTS scale, ~4.5× true size (readability over scale). */
export const DETAIL_REAL = 0.3
/** Component scale for a battle: heroic scale with a DEM, the old exaggerated size without. */
export const detailScale = (b: Battle) => (b.terrain.dem ? DETAIL_REAL : 1)
/** Wall-walk height for garrisons. */
export const wallHeight = (b: Battle) => CITY_WALL_H * detailScale(b)

type P2 = [number, number]

/** Point-in-polygon (even–odd). */
function inside(x: number, z: number, poly: P2[]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}
const ringDist = (x: number, z: number, poly: P2[]) => distToPolyline(x, z, [...poly, poly[0]])

/**
 * A walled city from its outline: brick curtain walls with crenellations and wall towers
 * (馬面), smaller corner towers, a gatehouse with barbican (甕城) on the edge facing each
 * cardinal direction, earth streets from the centre to the gates, and packed housing.
 */
type GateSpec = { at: P2; barbican: boolean }

function City({ w, d, seed, outline, gateSpec, walls = [], e = 1 }: { w: number; d: number; seed: number; outline?: P2[]; gateSpec?: GateSpec[]; walls?: P2[][]; e?: number }) {
  const t = 0.8 * e // wall thickness
  const h = CITY_WALL_H * e
  const real = e < 1
  const ek = e // component scale (the name e is reused for wall edges below)
  const mat = useMasonry()
  const houseBody = useRef<THREE.InstancedMesh>(null!)
  const houseRoof = useRef<THREE.InstancedMesh>(null!)

  const plan = useMemo(() => {
    const poly: P2[] = outline ?? [
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
      [w / 2, d / 2],
      [-w / 2, d / 2],
    ]
    const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length
    const cz = poly.reduce((a, p) => a + p[1], 0) / poly.length
    const edges = poly.map((a, i) => {
      const b = poly[(i + 1) % poly.length]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      const ux = (b[0] - a[0]) / len
      const uz = (b[1] - a[1]) / len
      const mx = (a[0] + b[0]) / 2
      const mz = (a[1] + b[1]) / 2
      // outward normal: the perpendicular pointing away from the centroid
      let nx = uz
      let nz = -ux
      if (nx * (mx - cx) + nz * (mz - cz) < 0) [nx, nz] = [-nx, -nz]
      return { a, b, len, ux, uz, mx, mz, nx, nz, rot: -Math.atan2(uz, ux) }
    })
    // gates: as given (snapped onto the nearest wall), else one per cardinal side at the middle of
    // the edge whose outward normal points most that way
    const gates = gateSpec
      ? gateSpec.map((g) => {
          let best = { d: Infinity, x: 0, z: 0, e: edges[0] }
          for (const e of edges) {
            const t = Math.max(0.05, Math.min(0.95, ((g.at[0] - e.a[0]) * e.ux + (g.at[1] - e.a[1]) * e.uz) / e.len))
            const x = e.a[0] + e.ux * e.len * t
            const z = e.a[1] + e.uz * e.len * t
            const dd = Math.hypot(g.at[0] - x, g.at[1] - z)
            if (dd < best.d) best = { d: dd, x, z, e }
          }
          return { x: best.x, z: best.z, rot: Math.atan2(-best.e.nx, -best.e.nz), e: best.e, barbican: g.barbican }
        })
      : (
          [
            [0, -1],
            [1, 0],
            [0, 1],
            [-1, 0],
          ] as P2[]
        ).map(([gx, gz]) => {
          const e = edges.reduce((best, e) => (e.nx * gx + e.nz * gz > best.nx * gx + best.nz * gz ? e : best))
          return { x: e.mx, z: e.mz, rot: Math.atan2(-e.nx, -e.nz), e, barbican: true }
        })
    // extra walls (wing walls to the river, an inner citadel): plain crenellated runs with end towers
    const extra = walls.flatMap((line) =>
      line.slice(0, -1).map((a, i) => {
        const b = line[i + 1]
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        const ux = (b[0] - a[0]) / len
        const uz = (b[1] - a[1]) / len
        return { a, b, len, ux, uz, mx: (a[0] + b[0]) / 2, mz: (a[1] + b[1]) / 2, nx: uz, nz: -ux, rot: -Math.atan2(uz, ux) }
      }),
    )
    // wall towers (馬面) every ~5 units (true scale: ~90 m), clear of the corners and gates
    const bastions: { x: number; z: number; rot: number }[] = []
    const spacing = real ? 0.9 : 5
    for (const e of edges) {
      const n = Math.floor(e.len / spacing)
      for (let k = 1; k < n; k++) {
        const f = k / n
        const x = e.a[0] + (e.b[0] - e.a[0]) * f
        const z = e.a[1] + (e.b[1] - e.a[1]) * f
        if (gates.some((g) => Math.hypot(g.x - x, g.z - z) < (real ? 0.5 : 3))) continue
        bastions.push({ x: x + e.nx * 0.55 * ek, z: z + e.nz * 0.55 * ek, rot: e.rot })
      }
    }
    // housing: a jittered grid inside the walls, off the streets and the wall walk
    const houses: { x: number; z: number; sx: number; sz: number; rot: number }[] = []
    const streets = gates.map((g) => [[cx, cz] as P2, [g.x, g.z] as P2])
    const cell = 1.45 * ek
    for (let x = cx - w; x <= cx + w; x += cell)
      for (let z = cz - d; z <= cz + d; z += cell) {
        if (!inside(x, z, poly) || ringDist(x, z, poly) < 2.4 * ek) continue
        if (streets.some((sg) => distToPolyline(x, z, sg) < 1.25 * ek)) continue
        if (walls.some((line) => distToPolyline(x, z, line) < 1.6 * ek)) continue
        const k = x * 3.7 + z * 1.3 + seed
        if (hash(k) > 0.3) continue // courtyards and gardens
        houses.push({
          x: x + hash(k * 2.1) * 0.15 * ek,
          z: z + hash(k * 3.3) * 0.15 * ek,
          sx: 1.0 + hash(k * 5.1) * 0.22,
          sz: 0.85 + hash(k * 6.7) * 0.18,
          rot: hash(k * 1.7) > 0 ? 0 : Math.PI / 2,
        })
      }
    // ground inside the walls and the streets
    const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)))
    const ground = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2)
    const uv = ground.attributes.uv
    const gp = ground.attributes.position
    for (let i = 0; i < uv.count; i++) uv.setXY(i, gp.getX(i) / 6, gp.getZ(i) / 6)
    const roads = streets.map(([[ax, az], [bx, bz]]) => {
      const len = Math.hypot(bx - ax, bz - az)
      return { x: (ax + bx) / 2, z: (az + bz) / 2, len, rot: -Math.atan2(bz - az, bx - ax) }
    })
    return { poly, edges, gates, bastions, houses, ground, roads, extra }
  }, [w, d, seed, outline, gateSpec, walls, ek, real])
  const { edges, gates, bastions, houses, ground, roads, extra } = plan
  const gateScale = real ? e : Math.min(1, Math.min(w, d) / 15) // small towns get smaller gatehouses

  const earth = useMemo(() => {
    const g = new THREE.MeshStandardMaterial({ ...pbr('aerial_ground_rock'), color: '#d8cdb4', roughness: 1 })
    const r = new THREE.MeshStandardMaterial({ ...pbr('aerial_ground_rock', 0.6), color: '#b8a98a', roughness: 1 })
    return { g, r }
  }, [])

  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const c = new THREE.Color()
    if (!houseBody.current || !houseRoof.current) return // the pipeline's house model is drawn instead
    houses.forEach((hs, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hs.rot)
      m.compose(new THREE.Vector3(hs.x, 0, hs.z), q, new THREE.Vector3(hs.sx * e, e, hs.sz * e))
      houseBody.current.setMatrixAt(i, m)
      houseRoof.current.setMatrixAt(i, m)
      c.set(PLASTER).offsetHSL(0, 0, hash(i * 2.7) * 0.04)
      houseBody.current.setColorAt(i, c)
      c.setScalar(1).offsetHSL(0, 0, hash(i * 4.1) * 0.06 - 0.03)
      houseRoof.current.setColorAt(i, c)
    })
    for (const r of [houseBody, houseRoof]) {
      r.current.count = houses.length
      r.current.instanceMatrix.needsUpdate = true
      if (r.current.instanceColor) r.current.instanceColor.needsUpdate = true
      r.current.computeBoundingSphere()
    }
  }, [houses])

  const modelHouses = useCallback(
    (info: { footprint: [number, number] }): Instance[] =>
      houses.map((hs, i) => ({
        x: hs.x,
        y: 0,
        z: hs.z,
        rot: hs.rot,
        // the model's footprint is its roof (eaves included): fit it to the procedural roof, 1.25 x 1.05 per unit of lot
        scale: Math.min((hs.sx * e * 1.25) / info.footprint[0], (hs.sz * e * 1.05) / info.footprint[1]),
        tint: new THREE.Color(1, 1, 1).offsetHSL(0, 0, hash(i * 2.7) * 0.06 - 0.03),
      })),
    [houses, e],
  )
  const bodyGeo = useMemo(() => new THREE.BoxGeometry(1.05, 0.55, 0.85).translate(0, 0.275, 0), [])
  const roofGeo = useMemo(() => gableRoof(1.25, 1.05, 0.45).translate(0, 0.55, 0), [])
  const crenel = useMemo(() => crenellations([...edges, ...extra], h, e), [edges, extra, h, e])
  const wallGeos = useMemo(() => [...edges, ...extra].map((ed) => worldBox(ed.len + t, h, t, BRICK_TILE * ek)), [edges, extra, h, t, ek])
  const towerGeo = useMemo(() => worldBox(1.7, 2.3, 1.7, BRICK_TILE), [])
  const bastionGeo = useMemo(() => worldBox(1.0 * e, h + 0.15 * e, 1.1 * e, BRICK_TILE * e), [h, e])
  const gateGeo = useMemo(() => worldBox(2.8, 2.1, 1.5, BRICK_TILE), [])
  const barbicanGeos = useMemo(
    () => [worldBox(4.0, 1.3, 0.6, BRICK_TILE), worldBox(0.6, 1.3, 1.9, BRICK_TILE)],
    [],
  )
  useEffect(() => () => [...wallGeos, towerGeo, bastionGeo, gateGeo, ...barbicanGeos, ground].forEach((g) => g.dispose()), [wallGeos, towerGeo, bastionGeo, gateGeo, barbicanGeos, ground])

  return (
    <group>
      <mesh geometry={ground} material={earth.g} position-y={0.02 * e} receiveShadow />
      {roads.map((r, i) => (
        <mesh key={i} position={[r.x, 0.035 * e, r.z]} rotation={[-Math.PI / 2, 0, r.rot]} material={earth.r} receiveShadow>
          <planeGeometry args={[r.len, 1.6 * e]} />
        </mesh>
      ))}
      {[...edges, ...extra].map((e, i) => (
        <mesh key={i} position={[e.mx, h / 2, e.mz]} rotation-y={e.rot} geometry={wallGeos[i]} material={mat.brick} castShadow receiveShadow />
      ))}
      {/* towers where the extra walls end or turn */}
      {walls.flatMap((line, li) =>
        line.map((p, i) => (
          <group key={`${li}-${i}`} position={[p[0], 0, p[1]]} scale={ek * 0.8}>
            <mesh position-y={1.15} geometry={towerGeo} material={mat.brick} castShadow receiveShadow />
            <Pavilion y={2.3} size={1.45} tile={mat.tile} />
          </group>
        )),
      )}
      <mesh geometry={crenel} material={mat.brick} castShadow />
      {bastions.map((b, i) => (
        <mesh key={i} position={[b.x, (h + 0.15 * e) / 2, b.z]} rotation-y={b.rot} geometry={bastionGeo} material={mat.brick} castShadow receiveShadow />
      ))}
      {/* corner towers (角樓) */}
      {edges.map((e, i) => (
        <group key={i} position={[e.a[0], 0, e.a[1]]} rotation-y={e.rot} scale={ek}>
          <mesh position-y={1.15} geometry={towerGeo} material={mat.brick} castShadow receiveShadow />
          <Pavilion y={2.3} size={1.45} tile={mat.tile} />
        </group>
      ))}
      {/* gatehouses (城樓) with barbicans (甕城) outside */}
      {gates.map((g, i) => (
        <group key={i} position={[g.x, 0, g.z]} rotation-y={g.rot} scale={gateScale}>
          <mesh position-y={1.05} geometry={gateGeo} material={mat.brick} castShadow receiveShadow />
          <Pavilion y={2.1} size={2.3} tiers={2} tile={mat.tile} />
          {g.barbican && (
            <>
              <mesh position={[0, 0.65, -2.6]} geometry={barbicanGeos[0]} material={mat.brick} castShadow receiveShadow />
              <mesh position={[-1.7, 0.65, -1.6]} geometry={barbicanGeos[1]} material={mat.brick} castShadow receiveShadow />
              <mesh position={[1.7, 0.65, -1.6]} geometry={barbicanGeos[1]} material={mat.brick} castShadow receiveShadow />
            </>
          )}
        </group>
      ))}
      {/* houses: the pipeline's Song house (house_song.glb) fitted to each lot, else the procedural ones */}
      <ModelOr
        name="house_song"
        instances={modelHouses}
        fallback={
          <>
      <instancedMesh ref={houseBody} args={[bodyGeo, undefined, Math.max(1, houses.length)]} castShadow receiveShadow>
        <meshStandardMaterial roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={houseRoof} args={[roofGeo, mat.tile, Math.max(1, houses.length)]} castShadow receiveShadow />
          </>
        }
      />
    </group>
  )
}

/** A hipped pavilion roof (one or two tiers) on top of a tower or gatehouse. */
function Pavilion({ y, size, tiers = 1, tile }: { y: number; size: number; tiers?: number; tile: THREE.Material }) {
  return (
    <group position-y={y}>
      <mesh position-y={0.45} castShadow>
        <boxGeometry args={[size * 0.78, 0.9, size * 0.62]} />
        <meshStandardMaterial color="#7b3b2c" roughness={0.9} />
      </mesh>
      <mesh position-y={1.05} rotation-y={Math.PI / 4} castShadow material={tile}>
        <coneGeometry args={[size * 0.82, 0.75, 4]} />
      </mesh>
      {tiers > 1 && (
        <>
          <mesh position-y={1.55} castShadow>
            <boxGeometry args={[size * 0.5, 0.6, size * 0.4]} />
            <meshStandardMaterial color="#7b3b2c" roughness={0.9} />
          </mesh>
          <mesh position-y={2.05} rotation-y={Math.PI / 4} castShadow material={tile}>
            <coneGeometry args={[size * 0.55, 0.6, 4]} />
          </mesh>
        </>
      )}
    </group>
  )
}

/** Gable roof: a triangular prism along x. */
function gableRoof(len: number, depth: number, rise: number) {
  const s = new THREE.Shape()
  s.moveTo(-depth / 2, 0)
  s.lineTo(depth / 2, 0)
  s.lineTo(0, rise)
  s.closePath()
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false })
  g.translate(0, 0, -len / 2)
  g.rotateY(Math.PI / 2)
  return g
}

/** Merlons along the top of the wall circuit, merged into one geometry. */
function crenellations(edges: { a: P2; ux: number; uz: number; nx: number; nz: number; len: number; rot: number }[], h: number, e = 1) {
  const parts: THREE.BufferGeometry[] = []
  const ek = e
  const step = 0.9 * e
  const q = new THREE.Quaternion()
  const m = new THREE.Matrix4()
  for (const e of edges) {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), e.rot)
    for (let s = 0; s <= e.len; s += step) {
      const x = e.a[0] + e.ux * s + e.nx * 0.25 * ek
      const z = e.a[1] + e.uz * s + e.nz * 0.25 * ek
      m.compose(new THREE.Vector3(x, h + 0.16 * ek, z), q, new THREE.Vector3(ek, ek, ek))
      parts.push(worldBox(0.42, 0.32, 0.3, BRICK_TILE).applyMatrix4(m))
    }
  }
  return mergeBoxes(parts)
}

function mergeBoxes(parts: THREE.BufferGeometry[]) {
  const pos: number[] = []
  const nor: number[] = []
  const uvs: number[] = []
  const idx: number[] = []
  let off = 0
  for (const p of parts) {
    const g = p
    pos.push(...(g.attributes.position.array as Float32Array))
    nor.push(...(g.attributes.normal.array as Float32Array))
    uvs.push(...(g.attributes.uv.array as Float32Array))
    for (const i of g.index!.array) idx.push(i + off)
    off += g.attributes.position.count
    p.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  out.setIndex(idx)
  return out
}

/**
 * A Mongol siege fort (堡): at the old map scale a palisade ring; at true scale a rammed-earth
 * rampart (~6 m) round the footprint, with a timber watchtower and tents inside.
 */
function Fort({ w, d, e = 1 }: { w: number; d: number; e?: number }) {
  const real = e < 1
  const rampart = useMemo(() => {
    if (!real) return null
    const n = 64
    const parts: THREE.BufferGeometry[] = []
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2
      const a1 = ((i + 1) / n) * Math.PI * 2
      const p0 = [(Math.cos(a0) * w) / 2, (Math.sin(a0) * d) / 2]
      const p1 = [(Math.cos(a1) * w) / 2, (Math.sin(a1) * d) / 2]
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(p1[1] - p0[1], p1[0] - p0[0]))
      m.compose(new THREE.Vector3((p0[0] + p1[0]) / 2, 0.03, (p0[1] + p1[1]) / 2), q, new THREE.Vector3(1, 1, 1))
      parts.push(worldBox(len + 0.02, 0.06, 0.08, 0.5).applyMatrix4(m))
    }
    return mergeBoxes(parts)
  }, [w, d, real])
  const earth = useMemo(() => new THREE.MeshStandardMaterial({ ...pbr('aerial_ground_rock', 0.5), color: '#b59f7a', roughness: 1 }), [])
  const posts = []
  if (!real) {
    const n = 30
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      posts.push(
        <mesh key={i} position={[(Math.cos(a) * w) / 2, 0.9, (Math.sin(a) * d) / 2]} castShadow>
          <cylinderGeometry args={[0.22, 0.26, 1.8 + hash(i) * 0.2, 5]} />
          <meshStandardMaterial color="#6e5a42" roughness={1} />
        </mesh>,
      )
    }
  }
  // camp: tents scattered inside the rampart at true scale, three big ones on the old map
  const tents = real
    ? Array.from({ length: 60 }, (_, i) => {
        const r = Math.sqrt(hash(i * 3.1) + 0.5) * 0.42
        const a = (hash(i * 7.7) + 0.5) * Math.PI * 2
        return [Math.cos(a) * r * w, Math.sin(a) * r * d] as [number, number]
      })
    : ([
        [-1.8, 1.4],
        [1.9, -1.2],
        [1.4, 1.9],
      ] as [number, number][])
  return (
    <group>
      {posts}
      {rampart && <mesh geometry={rampart} material={earth} castShadow receiveShadow />}
      {/* watchtower */}
      <group scale={e}>
        <mesh position-y={1.6} castShadow receiveShadow>
          <boxGeometry args={[1.6, 3.2, 1.6]} />
          <meshStandardMaterial color="#7d6a52" roughness={1} />
        </mesh>
        <mesh position-y={3.55} rotation-y={Math.PI / 4} castShadow>
          <coneGeometry args={[1.5, 0.8, 4]} />
          <meshStandardMaterial color={ROOF} flatShading />
        </mesh>
      </group>
      {/* tents (felt gers at true scale) */}
      {tents.map(([x, z], i) => (
        <mesh key={i} position={[x, 0.45 * e, z]} scale={e} castShadow>
          <coneGeometry args={[0.8, 0.9, 6]} />
          <meshStandardMaterial color="#d8ccb0" roughness={1} />
        </mesh>
      ))}
    </group>
  )
}

/** A floating bridge of boats under a plank deck; at true scale an ~8 m deck on 12 m pontoons. */
/**
 * The floating bridge (浮梁) between two cities: a plank deck on moored boats. With `stakes`, the
 * barrier of 元史 阿朮傳 too: "植木江中，聯以鐵鎖，中造浮梁" — rows of stakes driven into the river
 * either side of the bridge, linked by iron chains.
 */
function Bridge({ w, d, e = 1, stakes = false }: { w: number; d: number; e?: number; stakes?: boolean }) {
  const k = e < 1 ? e / 0.3 : 1 // heroic scale with a DEM
  const deckW = e < 1 ? 0.32 * k : w * 0.6
  const boatLen = e < 1 ? 0.5 * k : w - 0.6
  const step = e < 1 ? 0.3 * k : 1.3
  const boats = Math.floor(d / step)
  const stake = useRef<THREE.InstancedMesh>(null!)
  const rows = stakes ? [-w / 2 + 0.15, w / 2 - 0.15] : []
  const per = Math.floor(d / (0.32 * k))
  useLayoutEffect(() => {
    if (!stake.current) return
    const m = new THREE.Matrix4()
    let n = 0
    for (const x of rows)
      for (let i = 0; i <= per; i++) {
        const z = -d / 2 + (i / per) * d
        m.makeRotationZ(hash(i * 3.1 + x) * 0.15).setPosition(x + hash(i * 7.7 + x) * 0.05 * k, 0, z)
        stake.current.setMatrixAt(n++, m)
      }
    stake.current.count = n
    stake.current.instanceMatrix.needsUpdate = true
    stake.current.computeBoundingSphere()
  }, [rows.length, per, d, k])
  return (
    <group position-y={e < 1 ? 0.01 : 0.05}>
      <mesh position-y={e < 1 ? 0.09 * k : 0.35} castShadow receiveShadow>
        <boxGeometry args={[deckW, e < 1 ? 0.03 * k : 0.12, d]} />
        <meshStandardMaterial color="#8a6a45" roughness={0.9} />
      </mesh>
      {Array.from({ length: boats }, (_, i) => (
        <mesh key={i} position={[0, e < 1 ? 0.03 * k : 0.12, -d / 2 + step / 2 + i * step]} rotation-z={Math.PI / 2} castShadow>
          <capsuleGeometry args={[e < 1 ? 0.07 * k : 0.3, boatLen, 2, 6]} />
          <meshStandardMaterial color="#5e4630" roughness={0.9} />
        </mesh>
      ))}
      {stakes && (
        <>
          <instancedMesh ref={stake} args={[undefined, undefined, rows.length * (per + 1)]} castShadow>
            <cylinderGeometry args={[0.025 * k, 0.035 * k, 0.5 * k, 5]} />
            <meshStandardMaterial color="#4a3826" roughness={0.95} />
          </instancedMesh>
          {/* iron chains slung along the stake heads */}
          {rows.map((x) => (
            <mesh key={x} position={[x, 0.2 * k, 0]}>
              <boxGeometry args={[0.012 * k, 0.012 * k, d]} />
              <meshStandardMaterial color="#2c2a28" roughness={0.5} metalness={0.7} />
            </mesh>
          ))}
        </>
      )}
    </group>
  )
}
