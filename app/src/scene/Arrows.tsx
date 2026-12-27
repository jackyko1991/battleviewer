import { Html, Line } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { catmullRom, type HeightFn } from '../engine/terrain'
import { useT } from '../i18n'
import type { Arrow, Battle, Phase, Vec2 } from '../schema/battle'
import { MAP_FONT, useMapFont } from '../ui/mapFont'
import { SUN_POSITION } from './sky'
import { lighten } from './tactical'

/**
 * Operation arrows (Hearts-of-Iron style): a wide root that narrows to a slender head, draped over
 * the ground and partly lit by it, a heavy near-black outline, soft diagonal bands drifting along the
 * body, the operation's name on its broad part, and a ✕ at the head when it failed. Bombardment is a dashed arc through the air instead.
 */
export function Arrows({ battle, height, phase }: { battle: Battle; height: HeightFn; phase: Phase }) {
  const color = useMemo(() => new Map(battle.factions.map((f) => [f.id, f.color])), [battle])
  const wl = battle.terrain.waterLevel
  const { l } = useT()
  return (
    <>
      {phase.fronts.map((f, i) =>
        f.label ? <FrontLabel key={`${phase.id}-f${i}`} path={f.closed ? [...f.path, f.path[0]] : f.path} text={l(f.label)} comb={f.style === 'comb'} height={height} wl={wl} /> : null,
      )}
      {phase.arrows.map((a, i) =>
        a.kind === 'bombard' ? (
          <Bombard key={`${phase.id}-${i}`} arrow={a} color={color.get(a.faction) ?? '#888'} height={height} wl={wl} />
        ) : (
          <OpArrow key={`${phase.id}-${i}`} arrow={a} color={color.get(a.faction) ?? '#888'} height={height} wl={wl} />
        ),
      )}
    </>
  )
}

const WIDTH = { attack: 2.6, relief: 2.2, retreat: 1.9, bombard: 0 } as const
const STYLE = { chevron: 0, sweep: 1, target: 2 } as const
const LIFT = 0.35 // above the ground (the relief is smooth at this scale)

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
attribute float aS;    // distance along the arrow (map units)
attribute float aV;    // 0..1 across
attribute float aHalf; // half width of the strip here (map units)
attribute float aBody; // half width of the shaft here
attribute float aLit;  // light on the ground here (1 = level ground)
varying float vLit;
varying float vDist;
varying float vBody;
varying float vS;
varying float vV;
varying float vHalf;
void main() {
  vS = aS; vV = aV; vHalf = aHalf; vBody = aBody; vLit = aLit;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vDist = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
  #include <fog_vertex>
}`

const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform vec3 uLight;
uniform float uTime;
uniform float uLen;
uniform float uHead;     // where the head meets the shaft (its inner corners)
uniform float uBodyHalf; // the shaft's half width there
uniform float uHeadHalf; // half the head's span, barb to barb
uniform float uSweep;    // how far the barb tips sweep back behind the inner corners
uniform float uTip;      // how far its point has got (map units); uLen when it is there
uniform float uSolid;    // 0..1: the advancing arrow over its own faint outline
uniform float uStyle;    // 0 chevron, 1 sweep, 2 target
uniform sampler2D uLabel;
uniform float uHasLabel;
varying float vS;
varying float vV;
varying float vHalf;
varying float vBody;
varying float vLit;
varying float vDist;
uniform float uLabelHalf; // half the label strip's width
// signed distance (map units, + outside) to the head: tip, barb, inner corner, inner corner, barb
float sdHead(vec2 p) {
  vec2 v[5];
  v[0] = vec2(uLen, 0.0);
  v[1] = vec2(uHead - uSweep, uHeadHalf);
  v[2] = vec2(uHead, uBodyHalf);
  v[3] = vec2(uHead, -uBodyHalf);
  v[4] = vec2(uHead - uSweep, -uHeadHalf);
  float d = dot(p - v[0], p - v[0]);
  float sg = 1.0;
  for (int i = 0; i < 5; i++) {
    int j = i == 0 ? 4 : i - 1;
    vec2 e = v[j] - v[i];
    vec2 w = p - v[i];
    vec2 q = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(q, q));
    bvec3 c = bvec3(p.y >= v[i].y, p.y < v[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) sg = -sg;
  }
  return sg * sqrt(d);
}
void main() {
  #include <logdepthbuf_fragment>
  // the arrow as one shape (Hearts of Iron): a shaft, and a slender head whose barbs sweep back
  // past the shaft; one thin outline runs round the whole of it. The strip under it is wide enough
  // for the head; the shape is cut here by its signed distance
  float xs = (vV - 0.5) * 2.0 * vHalf;            // across, map units from the spine
  // it is drawn twice: faint and whole, to show where it goes, and solid as far as its point has got
  float full = min(max(abs(xs) - vBody, vS - (uHead + uBodyHalf)), sdHead(vec2(vS, xs)));
  float s = vS + uLen - uTip; // the same shape, drawn back along the path
  float now = min(max(abs(xs) - vBody, s - (uHead + uBodyHalf)), sdHead(vec2(s, xs)));
  float aa = max(fwidth(xs) * 0.7, 1e-4);
  float ghost = 1.0 - smoothstep(-aa, aa, full);
  float solid = (1.0 - smoothstep(-aa, aa, now)) * uSolid;
  if (max(ghost, solid) <= 0.0) discard;
  float d = solid > 0.5 ? now : full;
  // the outline: about a fifth of the shaft's width on each side
  float ow = clamp(vBody * 0.34, 0.12, 0.34);
  float outline = 1.0 - smoothstep(ow - aa, ow + aa, -d);
  float across = clamp(abs(xs) / vBody, 0.0, 1.0);
  float head = smoothstep(uHead - uSweep - 1.2, uHead, solid > 0.5 ? s : vS); // the shaft eases into the head
  float t = vS / uLen;
  // soft diagonal bands drift towards the head, on the body only, gone when seen from far off
  float bands = 0.5 + 0.5 * sin((vS + xs * 0.8 - uTime * 1.9) * 2.1);
  bands = smoothstep(0.25, 0.75, bands) * (1.0 - head) * (1.0 - smoothstep(70.0, 230.0, vDist) * 0.7);
  // slightly rounded: lighter along the spine
  float spine = 1.0 - (head > 0.5 ? clamp(abs(xs) / uHeadHalf, 0.0, 1.0) : across);
  vec3 col = mix(uColor * 0.82, uLight, bands * 0.22 + spine * 0.18 + head * 0.12);
  col *= mix(1.0, vLit, 0.5); // half painted, half lit by the land under it
  vec3 edgeCol = uColor * 0.06 + vec3(0.008, 0.007, 0.006);
  col = mix(col, edgeCol, outline);
  float a = mix(0.84, 0.93, max(head, bands * 0.5));
  if (uStyle > 0.5 && uStyle < 1.5) {
    // sweep: a lighter-weight move, with a pulse running along it
    float pulse = smoothstep(0.0, 0.25, 1.0 - abs(fract(t * 1.5 - uTime * 0.35) - 0.5) * 2.0) * 0.25;
    col = mix(col, uLight, pulse * (1.0 - outline));
    a *= 0.88;
  }
  a = max(a, outline * 0.95) * max(smoothstep(0.0, 0.2, t), head); // fades in over the first fifth
  a *= max(solid, ghost * 0.26);
  // the label, lettered along the shaft (texture u runs tail -> shoulder, v across the shaft)
  if (uHasLabel > 0.5 && vS < uHead - uSweep) {
    vec4 tl = texture2D(uLabel, vec2(vS / uHead, clamp(0.5 + xs / (2.0 * uLabelHalf), 0.0, 1.0)));
    col = mix(col, tl.rgb, tl.a);
    a = max(a, tl.a * (0.45 + 0.55 * solid));
  }
  gl_FragColor = vec4(col, a * smoothstep(1.5, 9.0, vDist)); // out of the way close to the ground
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`

/** Seconds an arrow stands at its objective before it sets out again. */
const HOLD = 9

function OpArrow({ arrow, color, height, wl }: { arrow: Arrow; color: string; height: HeightFn; wl: number }) {
  const { l, lang } = useT()
  const { geo, len, headAt, bodyHalf, headHalf, sweep, mid, tip, width, westward } = useMemo(() => ribbon(arrow, height, wl), [arrow, height, wl])
  const text = arrow.label ? arrow.label[lang] : ''
  // a label lettered along a chevron arrow's body; sweeps and short arrows keep a floating label
  const lettered = useMapFont(arrow.style === 'chevron' ? text : '')
  const labelTex = useMemo(() => (lettered && text && arrow.style === 'chevron' ? labelTexture(text, headAt, width, westward) : null), [lettered, text, arrow.style, headAt, width, westward])
  const mat = useMemo(() => {
    const c = new THREE.Color(color)
    if (arrow.kind === 'retreat') c.lerp(new THREE.Color('#e8e2d0'), 0.5)
    else {
      // richer than the banners: it has to hold its own against the painted ground
      const hsl = c.getHSL({ h: 0, s: 0, l: 0 })
      c.setHSL(hsl.h, Math.min(1, hsl.s * 1.35), hsl.l)
    }
    return new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide, // (the strip winds clockwise seen from above)
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uColor: { value: c },
          uLight: { value: new THREE.Color(lighten('#' + c.getHexString(), 0.55)) },
          uTime: { value: 0 },
          uLen: { value: len },
          uHead: { value: headAt },
          uBodyHalf: { value: bodyHalf },
          uHeadHalf: { value: headHalf },
          uSweep: { value: sweep },
          uTip: { value: 0 },
          uSolid: { value: 1 },
          uStyle: { value: STYLE[arrow.style] },
          uLabelHalf: { value: width },
          uLabel: { value: null },
          uHasLabel: { value: 0 },
        },
      ]),
    })
  }, [arrow.kind, arrow.style, color, len, headAt, bodyHalf, headHalf, sweep, width])
  useEffect(() => {
    mat.uniforms.uLabel.value = labelTex
    mat.uniforms.uHasLabel.value = labelTex ? 1 : 0
    return () => labelTex?.dispose()
  }, [mat, labelTex])
  useEffect(() => () => void (geo.dispose(), mat.dispose()), [geo, mat])
  const ring = useRef<THREE.Mesh>(null)
  useFrame((_, dt) => {
    const time = (mat.uniforms.uTime.value += Math.min(dt, 0.1))
    // it goes forward at a march, stands a while, fades back to its outline and goes again
    const go = THREE.MathUtils.clamp(len / 9, 2.6, 7)
    const at = time % (go + HOLD)
    const there = at >= go
    const u = Math.min(1, at / go)
    mat.uniforms.uTip.value = len * (u * u * (3 - 2 * u))
    mat.uniforms.uSolid.value = Math.min(1, (go + HOLD - at) / 0.9)
    if (ring.current) {
      // the ring closes on the objective as the arrow comes up, and beats when it is there
      ring.current.scale.setScalar(there ? 1 + 0.12 * Math.sin((at - go) * 4) : 1.7 - 0.7 * u)
    }
  })
  return (
    <group>
      <mesh geometry={geo} material={mat} renderOrder={3} frustumCulled={false} />
      {arrow.style === 'target' && (
        // the objective: a ring in the side's colour round the arrow's point
        <group position={[tip[0], tip[1] - 0.25, tip[2]]} rotation-x={-Math.PI / 2}>
          <mesh ref={ring} renderOrder={2}>
            <ringGeometry args={[width * 1.5, width * 1.95, 48]} />
            <meshBasicMaterial color={color} transparent opacity={0.9} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        </group>
      )}
      {arrow.label && !labelTex && (
        <Html position={mid} center zIndexRange={[14, 0]}>
          <div className={`op-label ${arrow.kind}${arrow.fails ? ' failed' : ''}`} style={{ '--fc': color } as React.CSSProperties}>
            {l(arrow.label)}
          </div>
        </Html>
      )}
      {arrow.fails && (
        <Html position={tip} center zIndexRange={[14, 0]}>
          <div className="op-fail">✕</div>
        </Html>
      )}
    </group>
  )
}

type P2 = [number, number]

/** The draped arrow strip: 5 vertices across, a sample every ~0.4 units, a sharp shoulder at the head. */
function ribbon(arrow: Arrow, height: HeightFn, wl: number) {
  const W = (WIDTH[arrow.kind] / 2) * (arrow.style === 'sweep' ? 0.75 : 1)
  const pts = resample(catmullRom(arrow.path, 10), 0.4)
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const L = cum[cum.length - 1]
  // the head (Hearts of Iron): slender, its barbs swept back past the inner corners where it meets the
  // shaft; drawn by the shader inside a strip wide enough for it, from a little behind the barb tips
  const NECK = W * 0.5 // the shaft where it meets the head
  const headHalf = W * 1.95 // well wider than the root, so it reads as a head from afar
  const sweep = Math.min(W * 0.55, L * 0.08)
  const headLen = Math.min(W * 3.4, L * 0.4)
  const headAt = L - headLen
  const s0 = Math.max(0, headAt - sweep - 0.15) // the head begins here, and the strip is straight from here on
  const wide = headHalf * 1.06 // wide enough for the head all along: it travels the whole way
  // about 3:1 from root to neck, narrowing a little faster towards the head
  const ROOT = W * 1.35
  const bodyAt = (s: number) => ROOT + (NECK - ROOT) * Math.min(1, s / Math.max(headAt, 1e-6)) ** 1.15
  // stations: (index along pts, strip half width, shaft half width)
  const st: { i: number; s: number; half: number; body: number }[] = []
  for (let i = 0; i < pts.length; i++) {
    const s = cum[i]
    if (s < s0) st.push({ i, s, half: wide, body: bodyAt(s) })
    else {
      if (!st.length || st[st.length - 1].s < s0) {
        st.push({ i, s: s0, half: wide, body: bodyAt(s0) })
      }
      st.push({ i, s, half: wide, body: bodyAt(s) })
    }
  }
  const pos: number[] = []
  const aS: number[] = []
  const aV: number[] = []
  const aHalf: number[] = []
  const aBody: number[] = []
  const aLit: number[] = []
  const idx: number[] = []
  const y = (x: number, z: number) => Math.max(height(x, z), wl) + LIFT
  // the sun on the ground under the arrow, 1 on level ground
  const sun = new THREE.Vector3(...SUN_POSITION).normalize()
  const lit = (x: number, z: number) => {
    const n = new THREE.Vector3(y(x - 0.6, z) - y(x + 0.6, z), 1.2, y(x, z - 0.6) - y(x, z + 0.6)).normalize()
    return THREE.MathUtils.clamp((n.dot(sun) / sun.y) * 0.75 + 0.25, 0.35, 1.5)
  }
  // the head is straight: from the shoulder on the path to the tip, whatever the path does there
  const sh = (() => {
    let k = 0
    while (k < cum.length - 1 && cum[k + 1] < s0) k++
    const t = cum[k + 1] > cum[k] ? (s0 - cum[k]) / (cum[k + 1] - cum[k]) : 0
    const b = pts[Math.min(k + 1, pts.length - 1)]
    return [pts[k][0] + (b[0] - pts[k][0]) * t, pts[k][1] + (b[1] - pts[k][1]) * t] as P2
  })()
  const tipP = pts[pts.length - 1]
  const hl = Math.hypot(tipP[0] - sh[0], tipP[1] - sh[1]) || 1
  const hd: P2 = [(tipP[0] - sh[0]) / hl, (tipP[1] - sh[1]) / hl]
  st.forEach(({ i, s, half, body }, k) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const inHead = s >= s0
    const nx = inHead ? -hd[1] : -(b[1] - a[1]) / tl
    const nz = inHead ? hd[0] : (b[0] - a[0]) / tl
    const f = (s - s0) / Math.max(L - s0, 1e-6)
    const c: P2 = inHead ? [sh[0] + (tipP[0] - sh[0]) * f, sh[1] + (tipP[1] - sh[1]) * f] : pts[i]
    for (let j = 0; j < 5; j++) {
      const v = j / 4
      const x = c[0] + nx * (v - 0.5) * 2 * half
      const z = c[1] + nz * (v - 0.5) * 2 * half
      pos.push(x, y(x, z), z)
      aS.push(s)
      aV.push(v)
      aHalf.push(half)
      aBody.push(body)
      aLit.push(lit(x, z))
      if (k > 0 && j < 4) {
        const p = (k - 1) * 5 + j
        const q = k * 5 + j
        idx.push(p, q, p + 1, p + 1, q, q + 1)
      }
    }
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('aS', new THREE.Float32BufferAttribute(aS, 1))
  geo.setAttribute('aV', new THREE.Float32BufferAttribute(aV, 1))
  geo.setAttribute('aHalf', new THREE.Float32BufferAttribute(aHalf, 1))
  geo.setAttribute('aBody', new THREE.Float32BufferAttribute(aBody, 1))
  geo.setAttribute('aLit', new THREE.Float32BufferAttribute(aLit, 1))
  geo.setIndex(idx)
  const m = pts[Math.floor(pts.length * 0.45)]
  const e = pts[pts.length - 1]
  return {
    geo,
    len: L,
    headAt,
    bodyHalf: NECK,
    headHalf,
    sweep,
    mid: [m[0], y(m[0], m[1]) + 1.2, m[1]] as [number, number, number],
    width: W,
    westward: pts[pts.length - 1][0] < pts[0][0],
    tip: [e[0], y(e[0], e[1]) + 0.6, e[1]] as [number, number, number],
  }
}

/**
 * The label texture for an arrow body: u runs tail -> shoulder (the body's length), v across. Text sits
 * on the broad part behind the middle, white with a dark edge; on a westward arrow it is turned so it reads
 * left to right on a north-up map. (flipY is off: canvas row 0 = v 0.)
 */
function labelTexture(text: string, bodyLen: number, halfW: number, westward: boolean) {
  const H = 128
  const pxPerUnit = H / (2 * halfW)
  const W = Math.min(8192, Math.max(128, Math.round(bodyLen * pxPerUnit)))
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  let size = 72
  g.font = `italic 700 ${size}px ${MAP_FONT}`
  const span = W * 0.54 // from 15% to 69% of the body, before it gets slender
  const tw = g.measureText(text).width
  if (tw > span) {
    size = Math.floor((size * span) / tw)
    if (size < 32) return null
    g.font = `italic 700 ${size}px ${MAP_FONT}`
  }
  const cx = W * 0.42
  g.save()
  if (westward) {
    g.translate(W, H)
    g.rotate(Math.PI)
  }
  const x = westward ? W - cx : cx
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.lineJoin = 'round'
  g.lineWidth = 12
  g.strokeStyle = 'rgba(12, 9, 6, 0.9)'
  g.strokeText(text, x, H / 2 + 2)
  g.fillStyle = '#fffaf0'
  g.fillText(text, x, H / 2 + 2)
  g.restore()
  const t = new THREE.CanvasTexture(c)
  t.flipY = false
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function resample(p: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [p[0]]
  let carry = 0
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1]
    const [bx, bz] = p[i]
    const d = Math.hypot(bx - ax, bz - az)
    let t = step - carry
    while (t <= d) {
      out.push([ax + ((bx - ax) * t) / d, az + ((bz - az) * t) / d])
      t += step
    }
    carry = d - (t - step)
  }
  const last = p[p.length - 1]
  const tail = out[out.length - 1]
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > 1e-3) out.push(last)
  return out
}

/** Bombardment: dashed arcs from the engines to the target, the dashes flying towards it. */
function Bombard({ arrow, color, height, wl }: { arrow: Arrow; color: string; height: HeightFn; wl: number }) {
  const { l } = useT()
  const pts = useMemo(() => {
    const [a, b] = [arrow.path[0], arrow.path[arrow.path.length - 1]]
    const ya = Math.max(height(a[0], a[1]), wl) + 0.5
    const yb = Math.max(height(b[0], b[1]), wl) + 0.5
    const d = Math.hypot(b[0] - a[0], b[1] - a[1])
    return Array.from({ length: 41 }, (_, i) => {
      const t = i / 40
      return new THREE.Vector3(a[0] + (b[0] - a[0]) * t, ya + (yb - ya) * t + Math.sin(Math.PI * t) * d * 0.35, a[1] + (b[1] - a[1]) * t)
    })
  }, [arrow, height, wl])
  const line = useRef<{ material: { dashOffset: number } }>(null)
  useFrame((_, dt) => {
    if (line.current) line.current.material.dashOffset -= dt * 3
  })
  const top = pts[20]
  return (
    <group>
      <Line ref={line as never} points={pts} color={lighten(color, 0.3)} lineWidth={3} dashed dashSize={0.9} gapSize={0.7} transparent opacity={0.95} />
      {arrow.label && (
        <Html position={[top.x, top.y + 0.8, top.z]} center zIndexRange={[14, 0]}>
          <div className="op-label bombard" style={{ '--fc': color } as React.CSSProperties}>
            {l(arrow.label)}
          </div>
        </Html>
      )}
    </group>
  )
}

/**
 * A front's name lettered along the line: crisp HTML text at the line's middle, turned every frame
 * to the line's direction on screen (text painted on the ground blurs at this camera's grazing angle).
 */
function FrontLabel({ path, text, comb, height, wl }: { path: Vec2[]; text: string; comb: boolean; height: HeightFn; wl: number }) {
  const { camera, size } = useThree()
  const el = useRef<HTMLSpanElement>(null)
  const at = useMemo(() => {
    const p = resample(path, 0.5)
    const cum = [0]
    for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]))
    const half = cum[cum.length - 1] / 2
    const i = Math.max(1, cum.findIndex((c) => c >= half))
    const [x, z] = p[i]
    const [ax, az] = p[Math.max(0, i - 3)]
    const [bx, bz] = p[Math.min(p.length - 1, i + 3)]
    const y = (u: number, v: number) => Math.max(height(u, v), wl) + LIFT
    return { pos: new THREE.Vector3(x, y(x, z), z), a: new THREE.Vector3(ax, y(ax, az), az), b: new THREE.Vector3(bx, y(bx, bz), bz) }
  }, [path, height, wl])
  const pa = useMemo(() => new THREE.Vector3(), [])
  const pb = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    if (!el.current) return
    pa.copy(at.a).project(camera)
    pb.copy(at.b).project(camera)
    let ang = Math.atan2(-(pb.y - pa.y) * size.height, (pb.x - pa.x) * size.width)
    if (ang > Math.PI / 2) ang -= Math.PI
    if (ang < -Math.PI / 2) ang += Math.PI
    el.current.style.transform = `rotate(${ang}rad)`
  })
  return (
    <Html position={at.pos} center zIndexRange={[13, 0]}>
      <span ref={el} className={`front-label${comb ? ' comb' : ''}`}>
        {text}
      </span>
    </Html>
  )
}
