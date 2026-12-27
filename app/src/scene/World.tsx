import { Html } from '@react-three/drei'
import { type ThreeElements } from '@react-three/fiber'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useT } from '../i18n'
import type { Battle, Phase } from '../schema/battle'
import { distToPolyline, fbm, RELIEF_X, riverPath, type HeightFn } from '../engine/terrain'
import { hash } from '../engine/formation'
import { groundTextures } from './groundTextures'
import { pbr, worldBox } from './textures'
import { roadField } from './roadField'
import { ModelOr, useModelManifest, type Instance } from './InstancedModel'
import { Water } from './Water'
import { coverAt, useLandCover, useSatellite, type LandCover } from './landcover'
import { groundPaint, tacticalLayers } from './tactical'
import { HouseSet, pickKind, type HouseItem, type HouseKind } from './Houses'
import { buildCityWall, type WallRun, type WallTower } from './cityWall'
import { BARBICAN_DEPTH, BARBICAN_GATE, BARBICAN_HALF, cityPlan, DETAIL_REAL as CITY_DETAIL_REAL, gateScaleOf } from '../engine/city'
import { useViewer } from '../state/store'

/* ------------------------------------------------------------------ */
/* Terrain: a painted ground colour with six materials' detail and the  */
/* relief drawn in (groundMaterial); the palette below colours battles   */
/* without traced land cover                                            */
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
    // an even grid, with lines twice as close through the walled cities, whose moats and banks are narrow
    const cities = real ? battle.structures.filter((s) => s.kind === 'city') : []
    const step = real ? w / 520 : w / 240
    const spans = (axis: 0 | 1) => cities.map((c): [number, number] => [c.pos[axis] - c.size[axis] / 2 - 4, c.pos[axis] + c.size[axis] / 2 + 4])
    const g = gridGeometry(gridLines(w, step, spans(0)), gridLines(d, step, spans(1)), height, w, d)
    const pos = g.attributes.position
    g.computeVertexNormals()
    const nrm = g.attributes.normal
    const colors = new Float32Array(pos.count * 3)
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
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    // cavity: how far a vertex sits below (+, valleys) or above (-, ridges) the mean of a ring of
    // neighbours ~150 m out; the painted relief darkens valleys and catches light on ridges
    const cav = new Float32Array(pos.count)
    const R = real ? 1.5 : (2 * w) / 240
    const ring = [[R, 0], [-R, 0], [0, R], [0, -R], [R, R], [-R, -R], [R, -R], [-R, R]]
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      let sum = 0
      for (const [dx, dz] of ring) sum += height(THREE.MathUtils.clamp(x + dx, -w / 2, w / 2), THREE.MathUtils.clamp(z + dz, -d / 2, d / 2))
      cav[i] = sum / ring.length - pos.getY(i)
    }
    g.setAttribute('cavity', new THREE.BufferAttribute(cav, 1))
    return g
  }, [battle, height])

  const land = useLandCover(battle)
  const material = useMemo(() => groundMaterial(battle.meta.mapSize[0] / (real ? 1.7 : 7), land ?? null, battle.terrain.waterLevel), [battle, real, land])
  // base map: our terrain (0) or the modern satellite image (1, loaded on first use)
  const baseMap = useViewer((s) => s.baseMap)
  const sat = useSatellite(battle, baseMap === 'satellite')
  useEffect(() => {
    const u = material.userData.layer as { uLayer: { value: number }; satMap: { value: THREE.Texture | null } }
    u.satMap.value = sat
    u.uLayer.value = baseMap === 'satellite' && sat ? 1 : 0
  }, [material, baseMap, sat])
  if (land === undefined) return <Water battle={battle} height={height} /> // land cover still loading
  return (
    <>
      <mesh geometry={geom} material={material} receiveShadow />
      <Water battle={battle} height={height} />
    </>
  )
}

/** Grid lines across a side of length `size`, `step` apart, half that inside `fine` spans. */
function gridLines(size: number, step: number, fine: [number, number][]) {
  const out: number[] = []
  const n = Math.round(size / step)
  for (let i = 0; i < n; i++) {
    const v = -size / 2 + i * step
    out.push(v)
    if (fine.some(([a, b]) => v + step > a && v < b)) out.push(v + step / 2)
  }
  out.push(size / 2)
  return out
}

/** The ground as a grid on the given lines, laid out as a turned PlaneGeometry (uv 0,1 at the north-west). */
function gridGeometry(xs: number[], zs: number[], height: HeightFn, w: number, d: number) {
  const nx = xs.length
  const nz = zs.length
  const pos = new Float32Array(nx * nz * 3)
  const uv = new Float32Array(nx * nz * 2)
  const index = new Uint32Array((nx - 1) * (nz - 1) * 6)
  let k = 0
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const v = j * nx + i
      pos.set([xs[i], height(xs[i], zs[j]), zs[j]], v * 3)
      uv.set([xs[i] / w + 0.5, 0.5 - zs[j] / d], v * 2)
      if (i < nx - 1 && j < nz - 1) {
        index.set([v, v + nx, v + 1, v + nx, v + nx + 1, v + 1], k)
        k += 6
      }
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  g.setIndex(new THREE.BufferAttribute(index, 1))
  g.computeVertexNormals()
  return g
}

/**
 * The ground: a painted colour, placed by the traced satellite cover (crops, grass, woods, banks, bare
 * slopes), with the detail of the two strongest of six ground materials at each spot (groundTextures.ts).
 * The higher of the two shows through at a seam (gravel over grass, not a smear of both), and the detail
 * fades out with distance, where it would only show as a repeating grid.
 */
function groundMaterial(repeat: number, land: LandCover | null, waterLevel: number) {
  const base = pbr('grass_ground', repeat) // its maps only switch on the uv and tangent-frame code
  const tex = groundTextures()
  const m = new THREE.MeshStandardMaterial({ vertexColors: !land, map: base.map, normalMap: base.normalMap, roughnessMap: base.roughnessMap, roughness: 1, metalness: 0 })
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
    sh.uniforms.paintMap = { value: groundPaint().tex }
    sh.uniforms.uWl = { value: waterLevel }
    sh.uniforms.groundColour = tex.colour
    sh.uniforms.groundSurface = tex.surface
    sh.uniforms.groundMean = tex.mean
    sh.uniforms.tintMap = { value: land?.tint ?? null }
    sh.uniforms.coverMap = { value: land?.cover ?? null }
    sh.uniforms.uLandHalf = { value: land?.half ?? 1 }
    const fields = fieldTextures()
    sh.uniforms.fieldAtlas = { value: fields.atlas }
    const rfield = roadField()
    sh.uniforms.roadFieldTex = { value: rfield.tex }
    sh.uniforms.uMapHalf = rfield.half
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float cavity;\nvarying float vCav;\nvarying vec2 vLandUv;\nvarying float vRel;\nvarying vec3 vWN;\nuniform float uLandHalf;\nuniform float uWl;')
      // land uv: x east, z south; the image's row 0 (north, -z) is at v = 1. (The terrain mesh sits at the origin.)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCav = cavity;\nvRel = position.y - uWl;\nvWN = normal;\nvLandUv = vec2((position.x + uLandHalf) / (2.0 * uLandHalf), 1.0 - (position.z + uLandHalf) / (2.0 * uLandHalf));')
    // the chunks below are still #include lines at this point: expand them so their code can be patched
    for (const c of ['map_fragment', 'roughnessmap_fragment', 'normal_fragment_maps'] as const)
      sh.fragmentShader = sh.fragmentShader.replace(`#include <${c}>`, THREE.ShaderChunk[c])
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform highp sampler2DArray groundColour;\nuniform highp sampler2DArray groundSurface;\nuniform vec3 groundMean[6];\nuniform sampler2D tintMap;\nuniform sampler2D coverMap;\nuniform sampler2D satMap;\nuniform sampler2D zonesMap;\nuniform sampler2D linesMap;\nuniform sampler2D paintMap;\nuniform sampler2D fieldAtlas;\nuniform sampler2D roadFieldTex;\nuniform float uMapHalf;\nuniform float uLandHalf;\nuniform float uLayer;\nuniform float uWl;\nvarying float vCav;\nvarying vec2 vLandUv;\nvarying float vRel;\nvarying vec3 vWN;')
      .replace(
        '#include <map_pars_fragment>',
        `#include <map_pars_fragment>
        // detail of one material: its own scale and a rotated, ~3.4x larger one, blended by a slow sine
        // field so no repeat lines up. The gradients are taken once, outside any branch
        vec2 farUv(vec2 uv) { return mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.29 + vec2(0.37, 0.11); }
        float macroMix(vec2 uv) { return 0.4 + 0.35 * sin(uv.x * 0.41 + 1.3 * sin(uv.y * 0.23)) * sin(uv.y * 0.37 + 0.7); }
        vec4 layer2(sampler2DArray t, vec2 uv, float k, vec2 dx, vec2 dy) {
          vec2 fx = mat2(0.8, -0.6, 0.6, 0.8) * dx * 0.29, fy = mat2(0.8, -0.6, 0.6, 0.8) * dy * 0.29;
          return mix(textureGrad(t, vec3(uv, k), dx, dy), textureGrad(t, vec3(farUv(uv), k), fx, fy), macroMix(uv));
        }
        vec4 gSurf = vec4(0.5, 0.5, 0.92, 1.0); // blended normal xy, roughness, occlusion
        float gFade = 1.0;                      // detail strength: 1 close up, 0 far away
        float vhash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(vhash(i), vhash(i + vec2(1.0, 0.0)), f.x), mix(vhash(i + vec2(0.0, 1.0)), vhash(i + vec2(1.0)), f.x), f.y);
        }`,
      )
      .replace(
        'vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
        `vec4 sampledDiffuseColor = vec4(1.0);
        vec2 gdx = dFdx(vMapUv), gdy = dFdy(vMapUv);
        // texels per pixel: the detail goes once a repeat covers only a few dozen pixels
        gFade = 1.0 - smoothstep(0.012, 0.05, max(length(gdx), length(gdy)));
        vec3 gwn = normalize(vWN);
        float slope = 1.0 - gwn.y;
        // weights: 0 lush grass, 1 dry grass and stubble, 2 forest floor, 3 river mud, 4 bare earth, 5 cliff
        float gw[6];
        float wood = 0.0, bank = 0.0;
        vec2 cwp = (vLandUv * 2.0 - 1.0) * uLandHalf;
        float patchN = vnoise(cwp * 0.55 + 31.0) * 0.6 + vnoise(cwp * 1.7 - 12.0) * 0.4;
        float steepRock = smoothstep(0.30, 0.50, slope + (patchN - 0.5) * 0.16);
        #ifdef USE_LAND
          vec3 cover = texture2D(coverMap, vLandUv).rgb;
          vec3 tint = texture2D(tintMap, vLandUv).rgb;
          // the hills (岘山, 鹿門山 ...) are wooded to the top, as on today's imagery, also where the
          // traced cover is thin (quarried today)
          float hillWood = smoothstep(35.0, 110.0, vRel * 33.3) * (1.0 - smoothstep(0.3, 0.6, cover.b));
          wood = max(smoothstep(0.1, 0.7, cover.r), hillWood) * (1.0 - 0.6 * steepRock);
          // silt under the water (it shows through the shallows) and a ragged wet band above it
          float edgeN = (vnoise(cwp * 1.9 + 9.0) - 0.5) * 0.05 + (vnoise(cwp * 7.0 + 3.0) - 0.5) * 0.025;
          bank = (1.0 - smoothstep(0.02, 0.13, vRel + edgeN)) * smoothstep(0.05, 0.4, cover.b);
          float dryness = 1.0 - smoothstep(0.25, 0.85, cover.g + (patchN - 0.5) * 0.5);
        #else
          float dryness = smoothstep(0.35, 0.65, patchN);
        #endif
        float bare = smoothstep(0.66, 0.8, patchN) * 0.8;
        gw[3] = bank;
        gw[5] = (1.0 - bank) * steepRock;
        gw[2] = (1.0 - bank - gw[5]) * wood;
        float open = max(1.0 - gw[3] - gw[5] - gw[2], 0.0);
        gw[4] = open * bare;
        gw[1] = (open - gw[4]) * dryness;
        gw[0] = open - gw[4] - gw[1];
        int i1 = 0, i2 = 1;
        if (gw[1] > gw[0]) { i1 = 1; i2 = 0; }
        for (int i = 2; i < 6; i++) {
          if (gw[i] > gw[i1]) { i2 = i1; i1 = i; } else if (gw[i] > gw[i2]) i2 = i;
        }
        // repeats per map unit differ: litter and straw are pictured close up, rock from the air
        float gScale[6];
        gScale[0] = 1.7; gScale[1] = 3.7; gScale[2] = 4.3; gScale[3] = 2.3; gScale[4] = 2.9; gScale[5] = 1.0;
        gFade = 1.0 - smoothstep(0.012, 0.05, max(length(gdx), length(gdy)) * mix(1.0, gScale[i1], 0.5));
        float g1 = gw[i1] / max(gw[i1] + gw[i2], 1e-3);
        vec4 c1 = layer2(groundColour, vMapUv * gScale[i1], float(i1), gdx * gScale[i1], gdy * gScale[i1]);
        vec4 s1 = layer2(groundSurface, vMapUv * gScale[i1], float(i1), gdx * gScale[i1], gdy * gScale[i1]);
        vec3 r1 = c1.rgb / groundMean[i1], r2 = r1;
        gSurf = s1;
        float gb = 1.0; // share of the first material
        if (g1 < 0.98) {
          vec4 c2 = layer2(groundColour, vMapUv * gScale[i2], float(i2), gdx * gScale[i2], gdy * gScale[i2]);
          vec4 s2 = layer2(groundSurface, vMapUv * gScale[i2], float(i2), gdx * gScale[i2], gdy * gScale[i2]);
          r2 = c2.rgb / groundMean[i2];
          // height blend: the higher surface wins near the seam; far away it is a plain mix
          float h1 = g1 + (c1.a - 0.5) * 0.9 * gFade, h2 = 1.0 - g1 + (c2.a - 0.5) * 0.9 * gFade;
          float top = max(h1, h2) - mix(0.6, 0.18, gFade);
          float b1 = max(h1 - top, 0.0), b2 = max(h2 - top, 0.0);
          gb = b1 / (b1 + b2);
          gSurf = mix(s2, s1, gb);
        }
        gSurf = mix(vec4(0.502, 0.502, 0.93, 1.0), gSurf, vec4(vec3(gFade), gFade));
        // the textures' own variation round their mean colour
        vec3 detail3 = mix(vec3(1.0), clamp(mix(r2, r1, gb), 0.25, 2.4), 0.12 + 0.55 * gFade);
        float detail = dot(detail3, vec3(0.2126, 0.7152, 0.0722));
        #ifndef USE_LAND
          sampledDiffuseColor.rgb = groundMean[i1] * detail3 * gSurf.a;
        #else
          // the painted palette (linear): the satellite adds only patchwork brightness and a light hue nudge
          float cn = vnoise(cwp * 2.3) * 0.6 + vnoise(cwp * 7.1) * 0.4; // crowns and stands of trees
          vec3 pal[6];
          pal[0] = vec3(0.080, 0.112, 0.022);
          pal[1] = vec3(0.205, 0.205, 0.055);
          pal[2] = mix(vec3(0.036, 0.066, 0.018), vec3(0.062, 0.070, 0.026), smoothstep(0.5, 0.85, vnoise(cwp * 0.9 + 3.7))) * (0.75 + 0.5 * cn);
          pal[3] = mix(vec3(0.066, 0.056, 0.036), vec3(0.185, 0.155, 0.100), smoothstep(0.0, 0.085, vRel + edgeN));
          pal[4] = vec3(0.174, 0.138, 0.084);
          pal[5] = vec3(0.112, 0.108, 0.092);
          vec3 ground = mix(pal[i2], pal[i1], gb);
          float patchwork = clamp(dot(tint, vec3(0.2126, 0.7152, 0.0722)) / 0.17, 0.7, 1.35);
          float flatOpen = gw[0] + gw[1] + gw[4];
          ground = mix(ground * mix(1.0, patchwork, flatOpen), tint, 0.12 * flatOpen);
          // slow drifts over kilometres: brightness, and damp greener or drier yellower ground
          float drift = vnoise(cwp * 0.05 + 8.0) * 0.6 + vnoise(cwp * 0.17 - 3.0) * 0.4;
          ground *= 0.86 + 0.28 * drift;
          // broad patches of lusher and drier growth, a few hundred metres across: the fine grain is quiet,
          // so these carry the variety of the open ground
          float patches = smoothstep(0.38, 0.68, vnoise(cwp * 0.32 + 17.0) * 0.6 + vnoise(cwp * 0.8 - 6.0) * 0.4);
          ground *= mix(vec3(1.0), mix(vec3(0.72, 0.90, 0.78), vec3(1.22, 1.12, 0.88), patches), 0.75 * flatOpen);
          ground *= mix(vec3(0.92, 1.03, 0.92), vec3(1.08, 1.0, 0.92), vnoise(cwp * 0.035 + 40.0));
          // farmland: the open, flat crop ground is cut into plots squared to the nearest road (the road
          // field), beyond a grass verge, each a rice paddy, a millet field or vegetable beds, with darker
          // earth dikes (田埂) between
          {
            vec2 wp = vec2(vLandUv.x * 2.0 - 1.0, (1.0 - vLandUv.y) * 2.0 - 1.0) * uLandHalf; // world x, z
            vec4 rf = texture2D(roadFieldTex, (wp + uMapHalf) / (2.0 * uMapHalf));
            float rd = rf.b * 24.0; // distance to the road
            // domain warp: the parcels and fields are laid out on gently warped ground, so their borders
            // wander as real ones do instead of running ruler-straight (a broad sway and a finer wobble)
            vec2 wq = wp + (vec2(vnoise(wp * 0.09 + 11.3), vnoise(wp * 0.09 - 7.1)) - 0.5) * 3.2
                         + (vec2(vnoise(wp * 0.35 + 2.0), vnoise(wp * 0.35 - 5.0)) - 0.5) * 0.25;
            float mn = vnoise(wp * 0.5 + 1.7); // breaks up the mask edges below
            // straight rectangular plots in irregular parcels (a jittered Voronoi of ~8-unit cells, not a
            // square lattice, whose clipped edges read as a grid), each squared to the road nearest its seed
            // and edged with a field bank. Plots shaped by distance to a road curve into rings round its
            // ends and bends, so the distance only keeps a grass verge along the road
            vec2 gp = wq / 11.0;
            vec2 gi = floor(gp), gf = fract(gp);
            vec2 mo = vec2(0.0), mr = vec2(0.0);
            float md = 8.0;
            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
              vec2 o = vec2(float(i), float(j));
              vec2 h = fract(sin(vec2(dot(gi + o, vec2(127.1, 311.7)), dot(gi + o, vec2(269.5, 183.3)))) * 43758.5453);
              vec2 r = o + 0.1 + 0.8 * h - gf;
              float d = dot(r, r);
              if (d < md) { md = d; mr = r; mo = o; }
            }
            float edge = 8.0; // distance to the parcel border, in cells
            vec2 nb = vec2(0.0); // the lot across that border
            for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
              vec2 o = mo + vec2(float(i), float(j));
              vec2 h = fract(sin(vec2(dot(gi + o, vec2(127.1, 311.7)), dot(gi + o, vec2(269.5, 183.3)))) * 43758.5453);
              vec2 r = o + 0.1 + 0.8 * h - gf;
              vec2 dr = r - mr;
              if (dot(dr, dr) > 1e-5) {
                float de = dot(0.5 * (mr + r), normalize(dr));
                if (de < edge) { edge = de; nb = gi + o; }
              }
            }
            vec2 region = gi + mo;
            vec4 rr = texture2D(roadFieldTex, ((gp + mr) * 11.0 + uMapHalf) / (2.0 * uMapHalf));
            vec2 r2 = rr.rg * 2.0 - 1.0;
            float ra = 0.5 * atan(r2.y, r2.x);
            mat2 rot = mat2(cos(ra), -sin(ra), sin(ra), cos(ra));
            vec2 lp = rot * wq;
            // as on the ground (and in aerial photos): the fields fill each parcel edge to edge, cut into
            // long strips of uneven width that run parallel to the road (or square to it), some strips
            // cut again across, some gently curved; a strip runs on to the parcel's bank, meeting it at
            // whatever angle the bank has
            vec3 ph = fract(sin(vec3(dot(region, vec2(12.9898, 78.233)), dot(region, vec2(39.346, 11.135)), dot(region, vec2(73.156, 52.235)))) * 43758.5453);
            vec2 sl = ph.x < 0.7 ? lp : vec2(lp.y, -lp.x); // .x along the strips, .y across them
            float bend = ph.x > 0.85 ? 0.6 * ph.z : 0.0;
            float w0 = 2.0 + 2.2 * ph.y; // mean field width (units of 100 m): 200-420 m, as on a real plain
            float sv = (sl.y + bend * sin(sl.x * 0.3 + ph.z * 6.2832)) / w0 + region.x * 0.37 + region.y * 0.71;
            // strip boundaries at k + jitter(k): find the strip that holds sv
            float k0 = floor(sv);
            float bk0 = k0 + 0.35 * (fract(sin(k0 * 91.7 + ph.z * 17.0) * 43758.5453) - 0.5);
            float k = sv < bk0 ? k0 - 1.0 : k0;
            float lo = k + 0.35 * (fract(sin(k * 91.7 + ph.z * 17.0) * 43758.5453) - 0.5);
            float hi = k + 1.0 + 0.35 * (fract(sin((k + 1.0) * 91.7 + ph.z * 17.0) * 43758.5453) - 0.5);
            float acrossE = min(sv - lo, hi - sv) * w0;
            // most strips are cut across into fields 250-600 m long
            float sh = fract(sin(k * 53.1 + ph.y * 29.0) * 43758.5453);
            float L = sh < 0.2 ? 1e4 : 2.5 + 3.5 * fract(sh * 7.13);
            float su = sl.x / L + sh * 3.7;
            float alongE = min(fract(su), 1.0 - fract(su)) * L;
            vec2 cell = vec2(k + region.x * 101.0, floor(su) + region.y * 101.0);
            float pe = min(acrossE, alongE); // distance to the field's edge (world units)
            // most field edges carry a hedge or a line of trees (as across any old farmed plain); the
            // rest are bare banks. Which: by the edge's own id, so a hedge runs the whole length
            float bId = sv - lo < hi - sv ? k : k + 1.0;
            float hA = step(0.35, fract(sin(bId * 17.31 + ph.x * 41.0) * 43758.5453));
            float hB = step(0.5, fract(sin(floor(su + 0.5) * 23.7 + k * 3.1) * 43758.5453));
            float fieldHedge = acrossE < alongE ? hA * (1.0 - smoothstep(0.03, 0.09, acrossE)) : hB * (1.0 - smoothstep(0.03, 0.09, alongE));
            float whole = 1.0;
            // a headland round each lot (~100 m in from its border): where the border cuts the strips at a
            // slant it would leave slivers and small triangles; there the lot's main crop runs on unbroken,
            // with no field edges, as a ploughed headland does
            float inLot = smoothstep(0.4, 0.6, edge * 11.0);
            vec2 ph2 = fract(sin(vec2(dot(cell, vec2(39.3468, 11.135)), dot(cell, vec2(17.17, 91.7)))) * 24634.6345);
            if (inLot < 0.5) ph2 = vec2(0.2, ph.z * 0.3); // the headland: one field of the main crop, one furrow line
            // a parcel mostly grows one crop, with a few fields of another
            float pick = ph2.x < 0.35 || inLot < 0.5 ? ph.y : ph2.y;
            // furrows: each field its own angle (up to 25 degrees off the strip), pitch and strength, faint
            // (5-10%); a third are smooth (a flooded paddy, bare fallow); all fade out with distance, so no
            // stripe pattern tiles or shimmers from high up
            float fa = (ph2.y - 0.5) * 0.9;
            vec2 fdir = vec2(cos(fa), sin(fa));
            vec2 tuv = vec2(dot(sl, fdir), dot(sl, vec2(-fdir.y, fdir.x))) / (0.7 + 0.6 * fract(ph2.x * 7.7));
            // one 2x2 atlas (rice, millet / veg): a quadrant read with the unwrapped uv's gradients, so
            // mip levels do not seam at the wrap. Each is scaled by its mean linear luminance
            // (0.339 / 0.263 / 0.124), so a plot keeps the ground's brightness; each field a shade apart
            vec2 quad = pick < 0.45 ? vec2(0.0) : pick < 0.8 ? vec2(0.5, 0.0) : vec2(0.0, 0.5);
            vec2 auv = quad + 0.004 + fract(tuv) * 0.492;
            float lumN = pick < 0.45 ? 0.339 : pick < 0.8 ? 0.263 : 0.124;
            vec3 ftTex = textureGrad(fieldAtlas, auv, dFdx(tuv) * 0.492, dFdy(tuv) * 0.492).rgb / lumN;
            vec3 ftAvg = textureGrad(fieldAtlas, quad + 0.25, vec2(0.12, 0.0), vec2(0.0, 0.12)).rgb / lumN; // the crop's mean colour
            float fur = fract(ph2.x * 3.3 + ph2.y * 5.1) < 0.35 ? 0.0 : 0.15 + 0.2 * fract(ph2.y * 9.1);
            fur *= 1.0 - smoothstep(0.25, 0.9, length(fwidth(tuv)));
            vec3 ft = mix(ftAvg, ftTex, fur);
            ft *= (0.93 + 0.14 * fract(ph2.x * 13.7)) * (pick < 0.45 ? 0.84 : 1.0); // rice reads paler than its luminance
            // between the crops: pasture, fresh-ploughed earth, fallow stubble
            float rest = inLot < 0.5 ? 1.0 : fract(ph2.y * 31.7);
            if (rest < 0.14) ft = vec3(0.85, 1.1, 0.6) * (0.9 + 0.2 * ph2.x);
            else if (rest < 0.28) ft = vec3(1.25, 0.95, 0.7) * (0.85 + 0.2 * ph2.x);
            else if (rest < 0.34) ft = mix(ft, vec3(1.15, 1.0, 0.75), 0.6);
            fieldHedge *= inLot;
            float dike = inLot * (1.0 - smoothstep(0.0, 0.045, pe)) * (0.45 + 0.55 * vnoise(wp * 1.7)); // 田埂: thin, worn in places
            // the lot's border: a bank with a line of trees and scrub (a hedgerow), ~20 m wide
            vec2 pairId = min(region, nb) * 1.7 + max(region, nb) * 0.31; // same seen from either side
            float lotHedge = step(0.6, fract(sin(dot(pairId, vec2(12.71, 47.13))) * 43758.5453)); // 2 in 5 borders
            float lotLine = (1.0 - smoothstep(0.08, 0.2, edge * 11.0));
            dike = max(dike, lotLine * 0.8); // every lot border is at least a bank
            float hedge = max(lotLine * lotHedge, fieldHedge * 0.85) * (0.55 + 0.45 * smoothstep(0.25, 0.6, vnoise(wp * 1.3 + 4.0))); // with gaps
            // feathered by noise along woods, slopes and roads, so the fields fade raggedly into the verge
            float farm = (1.0 - smoothstep(0.05 + 0.1 * mn, 0.35 + 0.15 * mn, wood)) * (1.0 - smoothstep(0.02 + 0.03 * mn, 0.1 + 0.06 * mn, 1.0 - normalize(vWN).y)) * (1.0 - smoothstep(0.15, 0.4, cover.b));
            farm *= smoothstep(0.15, 0.4, max(cover.g, 0.3)) * (uLayer < 0.5 ? 1.0 : 0.0);
            farm *= smoothstep(0.16 + 0.15 * mn, 0.45 + 0.25 * mn, rd); // the verge along the road stays grass
            farm *= whole * (1.0 - bank);
            float gLum = dot(ground, vec3(0.2126, 0.7152, 0.0722));
            vec3 fieldCol = mix(ground * clamp(dot(ft, vec3(0.2126, 0.7152, 0.0722)), 0.4, 1.8), ft * gLum, 0.45);
            // macro variation over many fields at once: brightness, damp low ground (darker, greener) and
            // dry ground (yellower), so neighbouring fields read as one landscape, not a quilt
            float mac = vnoise(wp * 0.045 + 3.1) * 0.65 + vnoise(wp * 0.11 - 8.4) * 0.35;
            fieldCol *= 0.86 + 0.28 * mac;
            fieldCol = mix(fieldCol, fieldCol * vec3(0.84, 0.98, 0.8), smoothstep(0.5, 0.85, vnoise(wp * 0.03 + 20.0)) * 0.6);
            fieldCol = mix(fieldCol, fieldCol * vec3(1.12, 1.04, 0.84), smoothstep(0.5, 0.85, vnoise(wp * 0.03 - 20.0)) * 0.6);
            ground = mix(ground, fieldCol, farm * 0.65);
            ground = mix(ground, ground * vec3(0.7, 0.64, 0.52), dike * farm * 0.45);
            ground = mix(ground, ground * vec3(0.42, 0.52, 0.3), hedge * farm * 0.8); // dark green: relative, the ground is already dark in linear
          }
          // the lie of the land, as on an illustrated relief map: height tints (green lowland, tan and grey
          // heights) under a north-west hillshade. Strong from high up, where it draws the hills; light
          // close to the ground, where the sun does that work
          float relM = vRel * 33.3; // metres above the river (relief is exaggerated x3)
          float aloft = smoothstep(6.0, 70.0, cameraPosition.y - uWl);
          float gl = dot(ground, vec3(0.2126, 0.7152, 0.0722));
          vec3 hyp = mix(vec3(0.62, 1.12, 0.40), vec3(1.05, 1.02, 0.62), smoothstep(60.0, 190.0, relM));
          hyp = mix(hyp, vec3(1.06, 0.99, 0.88), smoothstep(190.0, 380.0, relM));
          ground = mix(ground, gl * hyp, smoothstep(20.0, 70.0, relM) * mix(0.15, 0.45, aloft));
          ground *= 1.0 + smoothstep(90.0, 330.0, relM) * mix(0.15, 0.7, aloft);
          float steep = smoothstep(0.004, 0.12, slope);
          float hs = dot(gwn, normalize(vec3(-1.0, 1.25, -1.0)));
          float shade = mix(1.0, clamp(0.34 + 0.95 * hs, 0.3, 1.3), steep * mix(0.35, 0.85, aloft));
          ground *= shade * mix(vec3(0.86, 0.98, 1.10), vec3(1.06, 1.02, 0.92), smoothstep(0.5, 1.15, shade));
          ground *= clamp(1.0 - vCav * mix(0.3, 0.6, aloft), 0.6, 1.3); // valleys sink, ridges catch the light
          float det = 1.0;
          if (uLayer > 0.5) {
            ground = texture2D(satMap, vLandUv).rgb; // today: the 2016 image as it is
            det = 0.25;
          }
          // lanes and tracks of the countryside (Vegetation.tsx), not on the modern satellite view
          vec4 pa = texture2D(paintMap, vLandUv);
          if (uLayer < 0.5) ground = mix(ground, pa.rgb * mix(1.0, detail, 0.5), pa.a);
          // operations map: faction zones tint the ground (still lit, so the relief reads through)
          vec4 zo = texture2D(zonesMap, vLandUv);
          // by hue only, at the ground's own brightness: a plain mix turned dark woods orange under red
          vec3 zHue = zo.rgb / max(dot(zo.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.05);
          // and mostly from high up: near the ground the land keeps its own colours, the borders still show
          ground = mix(ground, min(zHue, vec3(1.9)) * dot(ground, vec3(0.2126, 0.7152, 0.0722)), zo.a * mix(0.12, 0.8, aloft));
          sampledDiffuseColor.rgb = ground * mix(vec3(1.0), detail3, det) * mix(1.0, gSurf.a, det * 0.8);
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
        'vec4 texelRoughness = vec4( gSurf.b );',
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec3 mapN = vec3( gSurf.rg * 2.0 - 1.0, 0.0 );\nmapN.z = sqrt( max( 1.0 - dot( mapN.xy, mapN.xy ), 0.05 ) );',
      )
  }
  return m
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
// city-wall stone: one texture repeat is 8 courses (a little finer than the gatehouse model's)
const WALL_BRICK_TILE = 0.8

/** A ground plane whose texture runs along it: the map repeats every `tile` units along its length
 *  (x) and across it (y), so bricks and furrows follow a street or a ward whatever its angle. */
function TiledPlane({ w, h, tile, material, ...rest }: { w: number; h: number; tile: number; material: THREE.Material } & ThreeElements['mesh']) {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(w, h)
    const uv = g.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / tile)
    return g
  }, [w, h, tile])
  return <mesh geometry={geo} material={material} {...rest} />
}

/** A texture from app/public/textures, repeating, in colour space. */
function loadTex(name: string) {
  const url = `${import.meta.env.BASE_URL}textures/${name}`
  const x = new THREE.TextureLoader().load(url)
  x.userData.url = url
  x.wrapS = x.wrapT = THREE.RepeatWrapping
  x.colorSpace = THREE.SRGBColorSpace
  x.anisotropy = 8
  return x
}

/** The three field textures (pipeline/ai/texture.py), shared by the terrain and the city's field wards. */
const fieldTextures = (() => {
  let t: { rice: THREE.Texture; millet: THREE.Texture; veg: THREE.Texture; atlas: THREE.Texture } | null = null
  return () => {
    if (t) return t
    const rice = loadTex('field_rice_diff_1k.jpg')
    const millet = loadTex('field_millet_diff_1k.jpg')
    const veg = loadTex('field_veg_diff_1k.jpg')
    // the terrain shader is out of texture units: it reads all three from one 2x2 atlas
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2048
    const atlas = new THREE.CanvasTexture(canvas)
    atlas.colorSpace = THREE.SRGBColorSpace
    atlas.anisotropy = 8
    const parts: [THREE.Texture, number, number][] = [[rice, 0, 0], [millet, 1024, 0], [veg, 0, 1024]]
    for (const [tex, x, y] of parts) {
      const img = new Image()
      img.onload = () => {
        canvas.getContext('2d')!.drawImage(img, x, y, 1024, 1024)
        atlas.needsUpdate = true
      }
      img.src = (tex as THREE.Texture & { userData: { url: string } }).userData.url
    }
    t = { rice, millet, veg, atlas }
    return t
  }
})()

/** Shared PBR materials for masonry and roofs. */
function useMasonry() {
  return useMemo(() => {
    const brick = new THREE.MeshStandardMaterial({ ...pbr('brick_wall_02'), color: WALL, roughness: 1 })
    const tile = new THREE.MeshStandardMaterial({ ...pbr('ceramic_roof_01', 1.5), color: ROOF, roughness: 1, flatShading: true })
    // city walls: dressed-stone courses drawn in the gatehouse model's own stone and joint colours
    // (tools/textures/derive_wall_texture.py), darkened towards the foot by vertex colours
    const wallMap = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/wall_stone_diff_1k.jpg`)
    wallMap.wrapS = wallMap.wrapT = THREE.RepeatWrapping
    wallMap.colorSpace = THREE.SRGBColorSpace
    wallMap.anisotropy = 8
    const wall = new THREE.MeshStandardMaterial({ map: wallMap, color: '#ffffff', roughness: 1, vertexColors: true })
    // weathering at the scale of the whole wall, in world space so it never repeats with the
    // texture: broad patches of grime, and dark rain streaks running down the faces
    wall.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWallPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallPos = (modelMatrix * vec4(position, 1.0)).xyz;')
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWallPos;
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y);
}`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
  {
    vec2 h = vWallPos.xz;
    float along = h.x * 0.73 + h.y * 0.69;
    float grime = wNoise(h * 1.6) * 0.6 + wNoise(h * 5.0 + 7.0) * 0.4;
    float streak = wNoise(vec2(along * 9.0, vWallPos.y * 0.9));
    streak = smoothstep(0.55, 0.95, streak);
    diffuseColor.rgb *= mix(0.74, 1.04, grime) * (1.0 - 0.28 * streak);
    // a green-brown cast where it is dampest
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.86, 0.9, 0.74), smoothstep(0.55, 0.2, grime) * 0.6);
  }`,
        )
    }
    wall.customProgramCacheKey = () => 'city-wall-weathered'
    // walkway paving and coping: square grey paving bricks with moss in the joints (AI texture)
    const stone = new THREE.MeshStandardMaterial({ map: loadTex('paving_wall_diff_1k.jpg'), color: '#e4e0d8', roughness: 0.95 })
    return { brick, tile, wall, stone }
  }, [])
}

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
export const DETAIL_REAL = CITY_DETAIL_REAL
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

/** Gatehouse model from the asset pipeline, and the width it is fitted to (gate-local units, across the wall). */
/** Which local z side (of a run or tower turned by the edge's rot) faces out of the city. */
function outSide(e: { ux: number; uz: number; nx: number; nz: number }): 1 | -1 {
  return e.nx * -e.uz + e.nz * e.ux >= 0 ? 1 : -1
}

const GATE_MODEL = 'tower_gate_song'
const GATE_WIDTH = 3.0

function City({ w, d, seed, outline, gateSpec, walls = [], e = 1 }: { w: number; d: number; seed: number; outline?: P2[]; gateSpec?: GateSpec[]; walls?: P2[][]; e?: number }) {
  const t = 0.8 * e // wall thickness
  const h = CITY_WALL_H * e
  const real = e < 1
  const ek = e // component scale (the name e is reused for wall edges below)
  const mat = useMasonry()

  const plan = useMemo(() => {
    // wall edges and gates (engine/city.ts, shared with the countryside's roads and the terrain)
    const cp = cityPlan({ pos: [0, 0], size: [w, d], outline, gates: gateSpec }, e)
    const poly = cp.poly
    const edges = cp.edges
    const gates = cp.gates.map((g) => ({ ...g, e: edges[g.edge] }))
    const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length
    const cz = poly.reduce((a, p) => a + p[1], 0) / poly.length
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
    const bastions: { x: number; z: number; rot: number; out: 1 | -1 }[] = []
    const spacing = real ? 0.9 : 5
    for (const e of edges) {
      const n = Math.floor(e.len / spacing)
      for (let k = 1; k < n; k++) {
        const f = k / n
        const x = e.a[0] + (e.b[0] - e.a[0]) * f
        const z = e.a[1] + (e.b[1] - e.a[1]) * f
        if (gates.some((g) => Math.hypot(g.x - x, g.z - z) < (real ? 0.5 : 3))) continue
        bastions.push({ x: x + e.nx * 0.55 * ek, z: z + e.nz * 0.55 * ek, rot: e.rot, out: outSide(e) })
      }
    }
    // street plan (as a Song prefectural city): the city's own axis is its longest wall; a main
    // avenue runs straight in from each gate, and lanes fill the gaps, so the city is cut into walled
    // wards (坊). Each ward has courtyard houses round its edge; the central ward is the yamen (衙署)
    // on a platform, a large city has a pagoda ward, and the wards against the wall are often fields.
    const axis = edges.reduce((m, e) => (e.len > m.len ? e : m))
    const ux = axis.ux
    const uz = axis.uz
    const toW = (u: number, v: number): P2 => [cx + ux * u - uz * v, cz + uz * u + ux * v]
    const toL = (x: number, z: number): P2 => [(x - cx) * ux + (z - cz) * uz, -(x - cx) * uz + (z - cz) * ux]
    const loc = poly.map(([x, z]) => toL(x, z))
    const ext = [0, 1].map((k) => [Math.min(...loc.map((p) => p[k])), Math.max(...loc.map((p) => p[k]))])
    const LANE = 6 * ek
    // lines of constant u (dir 1, running along v) and constant v (dir 0, running along u)
    // each gate anchors an avenue; `side` is which half of the city the gate (and its avenue) is in
    const anchors: { at: number; side: number }[][] = [[], []]
    for (const g of gates) {
      const [gu, gv] = toL(g.x, g.z)
      const nu = g.e.nx * ux + g.e.nz * uz
      const nv = -g.e.nx * uz + g.e.nz * ux
      if (Math.abs(nu) > Math.abs(nv)) anchors[1].push({ at: gv, side: Math.sign(gu) })
      else anchors[0].push({ at: gu, side: Math.sign(gv) })
    }
    // gates on opposite walls that nearly line up share one line of the grid, but each keeps its own
    // straight avenue: `neg` on the near half, `pos` on the far half; they meet at the central plaza
    type Line = { at: number; neg: number; pos: number; main: boolean }
    const lines = [0, 1].map((k) => {
      const [lo, hi] = ext[k]
      const groups: { at: number; side: number }[][] = []
      for (const a of [...anchors[k]].sort((p, q) => p.at - q.at)) {
        const last = groups[groups.length - 1]
        if (last && a.at - last[last.length - 1].at < 2.5 * ek) last.push(a)
        else groups.push([a])
      }
      const m = groups.map((gr) => {
        const at = gr.reduce((t, a) => t + a.at, 0) / gr.length
        return { at, neg: gr.find((a) => a.side < 0)?.at ?? at, pos: gr.find((a) => a.side > 0)?.at ?? at }
      })
      const stops = [{ at: lo, neg: lo, pos: lo }, ...m, { at: hi, neg: hi, pos: hi }]
      const out: Line[] = []
      for (let i = 0; i < stops.length - 1; i++) {
        if (i > 0) out.push({ ...stops[i], main: true })
        const n = Math.max(1, Math.round((stops[i + 1].at - stops[i].at) / LANE))
        for (let j = 1; j < n; j++) {
          const at = stops[i].at + ((stops[i + 1].at - stops[i].at) * j) / n
          out.push({ at, neg: at, pos: at, main: false })
        }
      }
      return out.sort((p, q) => p.at - q.at)
    })
    // the central plaza (十字街 square): where the main avenues cross, big enough to take up any step
    // between a pair of avenues
    const nearest = (k: number) => lines[k].filter((l) => l.main).reduce<Line | null>((m, l) => (!m || Math.abs(l.at) < Math.abs(m.at) ? l : m), null)
    const pc = [nearest(0)?.at ?? 0, nearest(1)?.at ?? 0]
    const step = Math.max(0, ...lines.flat().map((l) => Math.abs(l.pos - l.neg)))
    const PLAZA = Math.max(2.0 * ek, step / 2 + 1.6 * ek)
    // a line's position on either side of the plaza (t: the coordinate along the line)
    const lineAt = (ln: Line, k: number, t: number) => (t < pc[k === 0 ? 1 : 0] ? ln.neg : ln.pos)
    const clear = (x: number, z: number, m: number) => inside(x, z, poly) && ringDist(x, z, poly) > m && !walls.some((line) => distToPolyline(x, z, line) < m)
    const streets: { a: P2; b: P2; wide: boolean }[] = []
    // a short straight from each gate onto its avenue
    for (const g of gates) {
      const [gu, gv] = toL(g.x, g.z)
      const nu = g.e.nx * ux + g.e.nz * uz
      const nv = -g.e.nx * uz + g.e.nz * ux
      // straight in from the gate: its avenue runs on the gate's own line to the plaza
      const inward = Math.abs(nu) > Math.abs(nv) ? toW(gu - Math.sign(nu) * 2.4 * ek, gv) : toW(gu, gv - Math.sign(nv) * 2.4 * ek)
      streets.push({ a: [g.x, g.z], b: inward, wide: true })
      // and out through the gate (and the barbican) to the road beyond
      const outLen = (g.barbican ? BARBICAN_DEPTH : 1.0) * gateScaleOf(w, d, e)
      streets.push({ a: [g.x, g.z], b: [g.x + g.e.nx * outLen, g.z + g.e.nz * outLen], wide: true })
    }
    for (const dir of [0, 1])
      for (const ln of lines[dir === 0 ? 1 : 0]) {
        const k = dir === 0 ? 1 : 0
        const [lo, hi] = ext[dir === 0 ? 0 : 1]
        const tc = pc[k === 0 ? 1 : 0]
        const inPlaza = Math.abs(ln.at - pc[k]) < PLAZA
        let run: P2[] = []
        for (let t = lo; t <= hi + 1e-6; t += 0.25 * ek) {
          const at = lineAt(ln, k, t)
          const p = dir === 0 ? toW(t, at) : toW(at, t)
          // the avenue breaks at the plaza (and where its two halves change line)
          const ok = clear(p[0], p[1], 1.4 * ek) && !(inPlaza && Math.abs(t - tc) < PLAZA - 0.1 * ek)
          if (ok) run.push(p)
          if ((!ok || t + 0.25 * ek > hi) && run.length > 1) {
            if (Math.hypot(run[run.length - 1][0] - run[0][0], run[run.length - 1][1] - run[0][1]) > 2 * ek) streets.push({ a: run[0], b: run[run.length - 1], wide: ln.main })
            run = []
          } else if (!ok) run = []
        }
      }
    // wards between the lines
    type Ward = { u0: number; u1: number; v0: number; v1: number; kind: 'ward' | 'yamen' | 'pagoda' | 'field' | 'partial' }
    const wards: Ward[] = []
    const inset = (l: { main: boolean } | undefined) => (l ? (l.main ? 1.1 : 0.75) * ek : 0)
    // a bounding line's position for a ward: on the ward's side of the plaza
    const bound = (k: number, i: number, mid: number) => (i < 0 ? ext[k][0] : i >= lines[k].length ? ext[k][1] : lineAt(lines[k][i], k, mid))
    for (let i = 0; i <= lines[0].length; i++)
      for (let j = 0; j <= lines[1].length; j++) {
        const um = ((i ? lines[0][i - 1].at : ext[0][0]) + (i < lines[0].length ? lines[0][i].at : ext[0][1])) / 2
        const vm = ((j ? lines[1][j - 1].at : ext[1][0]) + (j < lines[1].length ? lines[1][j].at : ext[1][1])) / 2
        let u0 = bound(0, i - 1, vm) + inset(lines[0][i - 1])
        let u1 = bound(0, i, vm) - inset(lines[0][i])
        let v0 = bound(1, j - 1, um) + inset(lines[1][j - 1])
        let v1 = bound(1, j, um) - inset(lines[1][j])
        // a ward against the plaza gives way to it, on whichever side leaves it the larger
        const pu0 = pc[0] - PLAZA - 0.4 * ek
        const pu1 = pc[0] + PLAZA + 0.4 * ek
        const pv0 = pc[1] - PLAZA - 0.4 * ek
        const pv1 = pc[1] + PLAZA + 0.4 * ek
        if (u0 < pu1 && u1 > pu0 && v0 < pv1 && v1 > pv0) {
          const cutU = um < pc[0] ? [u0, Math.min(u1, pu0)] : [Math.max(u0, pu1), u1]
          const cutV = vm < pc[1] ? [v0, Math.min(v1, pv0)] : [Math.max(v0, pv1), v1]
          if ((cutU[1] - cutU[0]) * (v1 - v0) >= (u1 - u0) * (cutV[1] - cutV[0])) [u0, u1] = cutU
          else [v0, v1] = cutV
        }
        if (u1 - u0 < 2 * ek || v1 - v0 < 2 * ek) continue
        const corners = [toW(u0, v0), toW(u1, v0), toW(u1, v1), toW(u0, v1)]
        // a ward cut by the city wall is built up without its own wall
        wards.push({ u0, u1, v0, v1, kind: corners.every(([x, z]) => clear(x, z, 1.6 * ek)) ? 'ward' : 'partial' })
      }
    // the yamen: the ward nearest the centre; a pagoda ward and fields in a large city
    if (wards.length) {
      const dc = (w: Ward) => Math.hypot((w.u0 + w.u1) / 2, (w.v0 + w.v1) / 2)
      const byC = wards.filter((w) => w.kind === 'ward').sort((p, q) => dc(p) - dc(q))
      byC[0].kind = 'yamen'
      if (byC.length > 12) {
        byC[Math.min(byC.length - 1, 3 + Math.floor((hash(seed) + 0.5) * 3))].kind = 'pagoda'
        // fields lie in the wards against the city wall
        const rd = (w: Ward) => {
          const [x, z] = toW((w.u0 + w.u1) / 2, (w.v0 + w.v1) / 2)
          return ringDist(x, z, poly)
        }
        const outer = [...byC].sort((p, q) => rd(p) - rd(q)).slice(0, Math.floor(byC.length * 0.3))
        outer.forEach((w, i) => {
          if (w.kind === 'ward' && hash(seed + i * 5.3) > 0.15) w.kind = 'field'
        })
      }
    }
    // courtyard houses round each ward's edge, facing in; a hall in the middle of the larger ones
    const houses: { x: number; z: number; sx: number; sz: number; rot: number; kind?: HouseKind }[] = []
    const rot0 = -Math.atan2(uz, ux)
    const wardWalls: { x: number; z: number; len: number; rot: number }[] = []
    for (const [wi, w] of wards.entries()) {
      const edgesL: [P2, P2][] = [
        [[w.u0, w.v0], [w.u1, w.v0]],
        [[w.u1, w.v0], [w.u1, w.v1]],
        [[w.u1, w.v1], [w.u0, w.v1]],
        [[w.u0, w.v1], [w.u0, w.v0]],
      ]
      if (w.kind === 'partial') {
        // houses packed in rows across the part of the ward inside the wall
        for (let u = w.u0 + 0.5 * ek; u < w.u1; u += 1.1 * ek)
          for (let v = w.v0 + 0.5 * ek; v < w.v1; v += 1.0 * ek) {
            const [x, z] = toW(u, v)
            const kk = seed + wi * 13.7 + u * 3.1 + v * 7.9
            if (!clear(x, z, 1.9 * ek) || hash(kk) > 0.3) continue
            houses.push({ x, z, sx: 0.9 + hash(kk * 2.1) * 0.15, sz: 0.75 + hash(kk * 3.3) * 0.1, rot: rot0, kind: pickKind(kk * 5.9, [[0, 6], [1, 2], [3, 1]]) })
          }
        continue
      }
      if (w.kind !== 'field')
        for (const [p, q] of edgesL) {
          const [ax, az] = toW(...p)
          const [bx, bz] = toW(...q)
          wardWalls.push({ x: (ax + bx) / 2, z: (az + bz) / 2, len: Math.hypot(bx - ax, bz - az), rot: -Math.atan2(bz - az, bx - ax) })
        }
      if (w.kind !== 'ward') continue
      const step = 1.05 * ek
      edgesL.forEach(([p, q], si) => {
        const L = Math.hypot(q[0] - p[0], q[1] - p[1])
        const tu = (q[0] - p[0]) / L
        const tv = (q[1] - p[1]) / L
        // inward normal of a clockwise-in-(u,v) ward edge
        const nu = -tv
        const nv = tu
        const n = Math.floor((L - 0.6 * ek) / step)
        for (let k = 0; k < n; k++) {
          const kk = seed + wi * 17.3 + si * 5.1 + k * 1.7
          if (hash(kk) > 0.38) continue // a gap: a gate, a garden, a well
          const t = 0.3 * ek + (k + 0.5) * ((L - 0.6 * ek) / n)
          const [x, z] = toW(p[0] + tu * t + nu * 0.55 * ek, p[1] + tv * t + nv * 0.55 * ek)
          houses.push({ x, z, sx: 0.9 + hash(kk * 2.1) * 0.15, sz: 0.75 + hash(kk * 3.3) * 0.1, rot: rot0 + (si % 2 ? Math.PI / 2 : 0), kind: pickKind(kk * 5.9, [[0, 6], [1, 3], [2, 1]]) })
        }
      })
      if ((w.u1 - w.u0) > 4 * ek && (w.v1 - w.v0) > 4 * ek && hash(seed + wi * 3.9) > -0.1) {
        const [x, z] = toW((w.u0 + w.u1) / 2, (w.v0 + w.v1) / 2)
        houses.push({ x, z, sx: 1.2, sz: 1.05, rot: rot0, kind: pickKind(seed + wi * 7.1, [[4, 2], [2, 1], [1, 1]]) })
      }
    }
    const landmarks = wards
      .filter((w) => w.kind !== 'ward' && w.kind !== 'partial')
      .map((w) => {
        const [x, z] = toW((w.u0 + w.u1) / 2, (w.v0 + w.v1) / 2)
        return { kind: w.kind, x, z, su: w.u1 - w.u0, sv: w.v1 - w.v0, rot: rot0 }
      })
    // ground inside the walls and the streets
    const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)))
    const ground = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2)
    const uv = ground.attributes.uv
    const gp = ground.attributes.position
    for (let i = 0; i < uv.count; i++) uv.setXY(i, gp.getX(i) / 6, gp.getZ(i) / 6)
    const roads = streets.map(({ a: [ax, az], b: [bx, bz], wide }) => {
      const len = Math.hypot(bx - ax, bz - az)
      return { x: (ax + bx) / 2, z: (az + bz) / 2, len, rot: -Math.atan2(bz - az, bx - ax), wide }
    })
    const [plx, plz] = toW(pc[0], pc[1])
    const plaza = { x: plx, z: plz, size: 2 * PLAZA, rot: rot0 }
    return { poly, edges, gates, bastions, houses, ground, roads, extra, wardWalls, landmarks, plaza }
  }, [w, d, seed, outline, gateSpec, walls, ek, real])
  const { edges, gates, bastions, houses, ground, roads, extra, wardWalls, landmarks, plaza } = plan
  const gateScale = gateScaleOf(w, d, e) // small towns get smaller gatehouses
  // the gatehouse model (AI-assisted, pipeline/ai) when the pipeline has it, else the procedural one
  const manifest = useModelManifest()
  const gateModel = !!manifest?.[GATE_MODEL]
  const gateInstances = useCallback(
    (info: { footprint: [number, number] }) =>
      gates.map((g) => ({ x: g.x, y: 0, z: g.z, rot: g.rot, scale: (gateScale * GATE_WIDTH) / info.footprint[0] })),
    [gates, gateScale],
  )

  const earth = useMemo(() => {
    // pale streets between darker blocks, as on a 信長 castle-town map
    const g = new THREE.MeshStandardMaterial({ ...pbr('aerial_ground_rock'), color: '#b3aa7e', roughness: 1 })
    // the same packed-earth tan as the roads painted on the country outside (Vegetation lanes)
    // streets: packed earth and worn flags (AI texture), in the country roads' tan
    const r = new THREE.MeshStandardMaterial({ map: loadTex('street_city_diff_1k.jpg'), color: '#d9cfbb', roughness: 1 })
    // the main avenues' brick-paved crown (the walkway paving texture), its courses along the street
    const paved = new THREE.MeshStandardMaterial({ map: loadTex('paving_wall_diff_1k.jpg'), color: '#cfc6b6', roughness: 0.95 })
    return { g, r, paved }
  }, [])


  const cityHouses = useMemo(
    (): HouseItem[] => houses.map((hs) => ({ x: hs.x, y: 0, z: hs.z, rot: hs.rot, scale: hs.sx * e * 1.1, kind: hs.kind ?? 0 })),
    [houses, e],
  )
  // the curtain wall in runs, open where a gatehouse stands; each run on a footing sunk into the ground
  // (so a wall on a slope or a bank never shows daylight under it)
  const runs = useMemo(() => {
    const out: WallRun[] = []
    const gap = 1.4 * gateScale
    for (const ed of [...edges, ...extra]) {
      const cuts = gates
        .filter((g) => g.e === ed)
        .map((g) => (g.x - ed.a[0]) * ed.ux + (g.z - ed.a[1]) * ed.uz)
        .sort((p, q) => p - q)
      let t0 = -t / 2
      for (const c of [...cuts, null]) {
        const t1 = c === null ? ed.len + t / 2 : c - gap
        if (t1 - t0 > 0.02) {
          const m = (t0 + t1) / 2
          out.push({ mx: ed.a[0] + ed.ux * m, mz: ed.a[1] + ed.uz * m, len: t1 - t0, rot: ed.rot, out: outSide(ed) })
        }
        if (c !== null) t0 = c + gap
      }
    }
    return out
  }, [edges, extra, gates, gateScale, t])
  // the wall circuit's masonry (cityWall.ts): battered curtain walls, wall towers (馬面) and the
  // platforms of the corner towers (角樓) and wall-end towers, as one brick and one stone mesh
  const towerTop = h + 0.12 * ek
  const wallMasonry = useMemo(() => {
    const towers: WallTower[] = [
      ...bastions.map((b): WallTower => ({ x: b.x, z: b.z, rot: b.rot, w: 1.0 * ek, d: 1.1 * ek, top: h, out: b.out, sides: 'front', wallFace: t / 2 - 0.55 * ek })),
      ...edges.map((ed): WallTower => ({ x: ed.a[0], z: ed.a[1], rot: ed.rot, w: 1.7 * ek, d: 1.7 * ek, top: towerTop, out: 1, sides: 'all' })),
      ...walls.flatMap((line) => line.map((p): WallTower => ({ x: p[0], z: p[1], rot: 0, w: 1.36 * ek, d: 1.36 * ek, top: towerTop, out: 1, sides: 'all' }))),
    ]
    // barbicans (甕城): a walled yard out in front of the gate, its outer gate straight ahead on the road
    const allRuns = [...runs]
    const k = gateScale
    for (const g of gates) {
      if (!g.barbican) continue
      const ux = -g.nz // along the wall
      const uz = g.nx
      const at = (along: number, out: number): [number, number] => [g.x + ux * along + g.nx * out, g.z + uz * along + g.nz * out]
      const depth = BARBICAN_DEPTH * k
      const half = BARBICAN_HALF * k
      const sideRot = -Math.atan2(g.nz, g.nx)
      const frontRot = -Math.atan2(uz, ux)
      // side walls, from the curtain wall's face out to the front wall
      for (const sd of [-1, 1] as const) {
        const [mx, mz] = at(sd * (half - t / 2), (t / 2 + depth - t / 2) / 2)
        allRuns.push({ mx, mz, len: depth - t / 2, rot: sideRot, out: sd })
      }
      // front wall in two halves round the outer gate
      const open = BARBICAN_GATE * k
      for (const sd of [-1, 1]) {
        const [mx, mz] = at((sd * (open + half)) / 2, depth - t / 2)
        allRuns.push({ mx, mz, len: half - open, rot: frontRot, out: -1 })
      }
    }
    return buildCityWall(allRuns, towers, h, t, ek, WALL_BRICK_TILE * ek)
  }, [runs, bastions, edges, walls, h, t, ek, towerTop, gates, gateScale])
  // gatehouse: two piers and a lintel over the passage; the barbican's front wall has its own gate
  const gateGeos = useMemo(() => ({ pier: worldBox(1.0, 2.1, 1.5, BRICK_TILE), lintel: worldBox(0.82, 0.7, 1.5, BRICK_TILE), foot: worldBox(3.0, 3, 1.9, BRICK_TILE) }), [])
  // the lintel over the barbican's outer gate (gate units, in the gate's group)
  const barbicanLintel = useMemo(() => worldBox(BARBICAN_GATE * 2 + 0.2, 0.5, t / gateScale, WALL_BRICK_TILE), [t, gateScale])
  useEffect(
    () => () => [wallMasonry.brick, wallMasonry.stone, ...Object.values(gateGeos), barbicanLintel, ground].forEach((g) => g.dispose()),
    [wallMasonry, gateGeos, barbicanLintel, ground],
  )

  return (
    <group>
      <mesh geometry={ground} material={earth.g} position-y={0.02 * e} receiveShadow />
      {roads.map((r, i) => (
        <TiledPlane key={i} w={r.len + (r.wide ? 0.3 : 0.5) * e} h={(r.wide ? 1.5 : 0.75) * e} tile={0.9 * e} material={earth.r} position={[r.x, (r.wide ? 0.045 : 0.035) * e, r.z]} rotation={[-Math.PI / 2, 0, r.rot]} receiveShadow />
      ))}
      {/* the central plaza, paved */}
      <TiledPlane w={plaza.size} h={plaza.size} tile={0.275 * e} material={earth.paved} position={[plaza.x, 0.05 * e, plaza.z]} rotation={[-Math.PI / 2, 0, plaza.rot]} receiveShadow />
      {/* a paved crown down the main avenues, with only a narrow earth edge either side */}
      {roads
        .filter((r) => r.wide)
        .map((r, i) => (
          <TiledPlane key={`p${i}`} w={r.len + 0.3 * e} h={1.1 * e} tile={0.275 * e} material={earth.paved} position={[r.x, 0.052 * e, r.z]} rotation={[-Math.PI / 2, 0, r.rot]} receiveShadow />
        ))}
      <mesh geometry={wallMasonry.brick} material={mat.wall} castShadow receiveShadow />
      <mesh geometry={wallMasonry.stone} material={mat.stone} castShadow receiveShadow />
      {/* pavilions on the corner platforms (角樓) and on the towers where the extra walls end or turn */}
      {edges.map((e, i) => (
        <group key={i} position={[e.a[0], 0, e.a[1]]} rotation-y={e.rot} scale={ek}>
          <Pavilion y={towerTop / ek} size={1.3} tile={mat.tile} />
        </group>
      ))}
      {walls.flatMap((line, li) =>
        line.map((p, i) => (
          <group key={`${li}-${i}`} position={[p[0], 0, p[1]]} scale={ek * 0.8}>
            <Pavilion y={towerTop / (ek * 0.8)} size={1.3} tile={mat.tile} />
          </group>
        )),
      )}
      {/* gatehouses (城樓) with barbicans (甕城) outside */}
      {gateModel && <ModelOr name={GATE_MODEL} instances={gateInstances} fallback={null} castShadow receiveShadow />}
      {gates.map((g, i) => (
        <group key={i} position={[g.x, 0, g.z]} rotation-y={g.rot} scale={gateScale}>
          <mesh position-y={-1.4} geometry={gateGeos.foot} material={mat.brick} receiveShadow />
          {!gateModel && (
            <>
          {[-1, 1].map((sd) => (
            <mesh key={sd} position={[sd * 0.9, 1.05, 0]} geometry={gateGeos.pier} material={mat.brick} castShadow receiveShadow />
          ))}
          <mesh position-y={1.75} geometry={gateGeos.lintel} material={mat.brick} castShadow receiveShadow />
          {/* the dark of the gate passage, and its doors standing open */}
          <mesh position-y={0.7}>
            <boxGeometry args={[0.8, 1.4, 1.2]} />
            <meshStandardMaterial color="#1c150f" roughness={1} side={THREE.BackSide} />
          </mesh>
          {[-1, 1].map((sd) => (
            <mesh key={sd} position={[sd * 0.36, 0.65, 0.78]} rotation-y={sd * 1.2} castShadow>
              <boxGeometry args={[0.4, 1.3, 0.06]} />
              <meshStandardMaterial color="#6e2a1e" roughness={0.85} />
            </mesh>
          ))}
          <Pavilion y={2.1} size={2.3} tiers={2} tile={mat.tile} />
            </>
          )}
          {g.barbican && (
            <mesh position={[0, h / gateScale - 0.25 - 0.035 * (ek / gateScale), -(BARBICAN_DEPTH - t / gateScale / 2)]} geometry={barbicanLintel} material={mat.wall} castShadow receiveShadow />
          )}
        </group>
      ))}
      <WardWalls walls={wardWalls} e={e} />
      {landmarks.map((l, i) => (
        <Landmark key={i} {...l} e={e} tile={mat.tile} brick={mat.brick} />
      ))}
      {/* houses: the pipeline's Song house (house_song.glb) fitted to each lot, else the procedural ones */}
      <HouseSet items={cityHouses} />
    </group>
  )
}

/** The low rammed-earth walls round each ward (坊牆), whitewashed with a tiled coping. */
function WardWalls({ walls, e }: { walls: { x: number; z: number; len: number; rot: number }[]; e: number }) {
  const body = useRef<THREE.InstancedMesh>(null!)
  const cap = useRef<THREE.InstancedMesh>(null!)
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    walls.forEach((w, i) => {
      q.setFromAxisAngle(up, w.rot)
      m.compose(new THREE.Vector3(w.x, 0.18 * e, w.z), q, new THREE.Vector3(w.len, 0.36 * e, 0.14 * e))
      body.current.setMatrixAt(i, m)
      m.compose(new THREE.Vector3(w.x, 0.38 * e, w.z), q, new THREE.Vector3(w.len + 0.05 * e, 0.06 * e, 0.24 * e))
      cap.current.setMatrixAt(i, m)
    })
    for (const r of [body, cap]) {
      r.current.instanceMatrix.needsUpdate = true
      r.current.computeBoundingSphere()
    }
  }, [walls, e])
  const n = Math.max(1, walls.length)
  return (
    <>
      <instancedMesh key={`b${n}`} ref={body} args={[undefined, undefined, n]} castShadow receiveShadow>
        <boxGeometry />
        <meshStandardMaterial color="#e4dccb" roughness={0.95} />
      </instancedMesh>
      <instancedMesh key={`c${n}`} ref={cap} args={[undefined, undefined, n]} castShadow>
        <boxGeometry />
        <meshStandardMaterial color="#4a4a48" roughness={0.8} />
      </instancedMesh>
    </>
  )
}


/** The special wards: the yamen (衙署) on its platform, a pagoda (塔), fields inside the walls. */
function Landmark({ kind, x, z, su, sv, rot, e, tile, brick }: { kind: string; x: number; z: number; su: number; sv: number; rot: number; e: number; tile: THREE.Material; brick: THREE.Material }) {
  // a field ward: vegetable beds, millet or a paddy (the same textures as the country outside)
  const field = useMemo(() => {
    if (kind !== 'field') return null
    const f = fieldTextures()
    const pick = hash(x * 3.1 + z * 7.7) + 0.5
    const map = pick < 0.5 ? f.veg : pick < 0.8 ? f.millet : f.rice
    return new THREE.MeshStandardMaterial({ map, roughness: 1 })
  }, [kind, x, z, e])
  if (kind === 'field')
    // the furrows run along the ward
    return <TiledPlane w={su} h={sv} tile={0.9 * e} material={field!} position={[x, 0.05 * e, z]} rotation={[-Math.PI / 2, 0, rot]} receiveShadow />
  if (kind === 'yamen')
    return (
      <group position={[x, 0, z]} rotation-y={rot}>
        {/* paved court, a stone platform, the main hall, and a gate hall in front */}
        <mesh position-y={0.06 * e} receiveShadow>
          <boxGeometry args={[su * 0.94, 0.04 * e, sv * 0.94]} />
          <meshStandardMaterial color="#cfc6b2" roughness={1} />
        </mesh>
        <mesh position-y={0.25 * e} material={brick} castShadow receiveShadow>
          <boxGeometry args={[su * 0.5, 0.5 * e, sv * 0.42]} />
        </mesh>
        <group position-y={0.5 * e} scale={e * 1.6}>
          <Pavilion y={0} size={Math.min(su, sv) / (e * 1.6) * 0.42} tiers={2} tile={tile} />
        </group>
        <group position={[0, 0, sv * 0.36]} scale={e}>
          <Pavilion y={0} size={Math.min(su, sv) / e * 0.25} tile={tile} />
        </group>
        {[-1, 1].map((sd) => (
          <group key={sd} position={[sd * su * 0.33, 0, -sv * 0.05]} rotation-y={Math.PI / 2} scale={e}>
            <Pavilion y={0} size={Math.min(su, sv) / e * 0.22} tile={tile} />
          </group>
        ))}
      </group>
    )
  // pagoda: seven diminishing storeys with flared eaves on a square base
  const base = Math.min(su, sv) * 0.3
  return (
    <group position={[x, 0, z]} rotation-y={rot}>
      <mesh position-y={0.1 * e} receiveShadow>
        <boxGeometry args={[su * 0.6, 0.2 * e, sv * 0.6]} />
        <meshStandardMaterial color="#cfc6b2" roughness={1} />
      </mesh>
      {Array.from({ length: 7 }, (_, i) => {
        const f = 1 - i * 0.09
        const hgt = 0.55 * e * (i ? 0.8 : 1.3)
        const y0 = 0.2 * e + (i ? 0.55 * e * 1.3 + 0.55 * e * 0.8 * (i - 1) : 0)
        return (
          <group key={i} position-y={y0}>
            <mesh position-y={hgt / 2} castShadow>
              <cylinderGeometry args={[base * f * 0.42, base * f * 0.45, hgt, 8]} />
              <meshStandardMaterial color="#d8cfbd" roughness={0.9} />
            </mesh>
            <mesh position-y={hgt} castShadow material={tile}>
              <cylinderGeometry args={[base * f * 0.38, base * f * 0.7, 0.12 * e, 8]} />
            </mesh>
          </group>
        )
      })}
      <mesh position-y={0.2 * e + 0.55 * e * 1.3 + 0.55 * e * 0.8 * 6 + 0.3 * e} castShadow>
        <coneGeometry args={[0.08 * e, 0.6 * e, 6]} />
        <meshStandardMaterial color="#b8923a" metalness={0.4} roughness={0.5} />
      </mesh>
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

function Landing({ end, d, k, deckW }: { end: number; d: number; k: number; deckW: number }) {
  const stone = '#b9b0a0'
  const z0 = end * (d / 2) // where the deck meets the landing
  const steps = 4
  const W = deckW * 3.2
  return (
    <group position-z={z0}>
      {/* steps rising from the water to the platform, then the platform itself on the bank */}
      {Array.from({ length: steps }, (_, i) => (
        <mesh key={i} position={[0, (0.05 * k * (i + 1)) / 2, end * (0.06 * k + i * 0.08 * k)]} receiveShadow castShadow>
          <boxGeometry args={[W - i * 0.02 * k, 0.05 * k * (i + 1), 0.09 * k]} />
          <meshStandardMaterial color={stone} roughness={1} />
        </mesh>
      ))}
      <mesh position={[0, 0.1 * k, end * (0.06 * k + steps * 0.08 * k + 0.35 * k)]} receiveShadow castShadow>
        <boxGeometry args={[W * 1.3, 0.2 * k, 0.75 * k]} />
        <meshStandardMaterial color={stone} roughness={1} />
      </mesh>
      {/* gateway: two red posts and a tiled lintel */}
      <group position={[0, 0.2 * k, end * (0.06 * k + steps * 0.08 * k + 0.2 * k)]}>
        {[-1, 1].map((sd) => (
          <mesh key={sd} position={[sd * W * 0.42, 0.22 * k, 0]} castShadow>
            <boxGeometry args={[0.04 * k, 0.44 * k, 0.04 * k]} />
            <meshStandardMaterial color="#8e2f22" roughness={0.8} />
          </mesh>
        ))}
        <mesh position-y={0.46 * k} castShadow>
          <boxGeometry args={[W * 1.0, 0.05 * k, 0.07 * k]} />
          <meshStandardMaterial color="#8e2f22" roughness={0.8} />
        </mesh>
        <mesh position-y={0.52 * k} rotation-y={Math.PI / 4} scale={[1, 1, 1]} castShadow>
          <coneGeometry args={[W * 0.62, 0.12 * k, 4]} />
          <meshStandardMaterial color="#45474a" roughness={0.8} />
        </mesh>
      </group>
      {/* mooring posts and anchor cables to the first boats */}
      {[-1, 1].map((sd) => (
        <group key={sd} position={[sd * W * 0.62, 0, end * 0.12 * k]}>
          <mesh position-y={0.14 * k} castShadow>
            <cylinderGeometry args={[0.03 * k, 0.035 * k, 0.28 * k, 6]} />
            <meshStandardMaterial color="#5a5048" roughness={0.9} />
          </mesh>
          <mesh position={[-sd * W * 0.3, 0.1 * k, -end * 0.35 * k]} rotation={[end * 0.35, sd * 0.9 * end, 0]}>
            <boxGeometry args={[0.008 * k, 0.008 * k, 0.8 * k]} />
            <meshStandardMaterial color="#2c2a28" roughness={0.5} metalness={0.6} />
          </mesh>
        </group>
      ))}
    </group>
  )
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
      {/* handrails along the deck */}
      {[-1, 1].map((sd) => (
        <mesh key={sd} position={[sd * deckW * 0.48, (e < 1 ? 0.09 * k : 0.35) + (e < 1 ? 0.06 * k : 0.25), 0]} castShadow>
          <boxGeometry args={[e < 1 ? 0.012 * k : 0.05, e < 1 ? 0.012 * k : 0.05, d]} />
          <meshStandardMaterial color="#6b5034" roughness={0.9} />
        </mesh>
      ))}
      {/* the ferry landings (渡口) at both ends: a stone landing stage stepping down to the deck, a
          timber gateway (牌樓) and mooring posts with the bridge's anchor cables */}
      {[-1, 1].map((end) => (
        <Landing key={end} end={end} d={d} k={e < 1 ? k : 3} deckW={deckW} />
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
