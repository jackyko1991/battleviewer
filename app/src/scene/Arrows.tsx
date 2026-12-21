import { Html, Line } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { catmullRom, type HeightFn } from '../engine/terrain'
import { useT } from '../i18n'
import type { Arrow, Battle, Phase, Vec2 } from '../schema/battle'
import { lighten } from './tactical'

/**
 * Operation arrows (Hearts-of-Iron style): a wide arrow draped over the ground from tail to head,
 * chevrons scrolling towards the head, a dark outline, the operation's name beside it, and a ✕ at
 * the head when it failed. Bombardment is a dashed arc through the air instead.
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
attribute float aHalf; // half width here (map units)
varying float vS;
varying float vV;
varying float vHalf;
void main() {
  vS = aS; vV = aV; vHalf = aHalf;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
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
uniform float uHead;   // where the head starts
uniform float uReveal; // 0..1: the arrow draws itself out when the phase opens
uniform float uStyle;  // 0 chevron, 1 sweep, 2 target
uniform sampler2D uLabel;
uniform float uHasLabel;
varying float vS;
varying float vV;
varying float vHalf;
void main() {
  #include <logdepthbuf_fragment>
  if (vS > uReveal * uLen) discard;
  float across = abs(vV - 0.5) * 2.0;           // 0 centre .. 1 edge
  float inside = (1.0 - across) * vHalf;          // map units in from the edge
  float outline = 1.0 - smoothstep(0.14, 0.24, inside);
  float head = step(uHead, vS);
  // chevrons ( > ) scrolling to the head; solid head
  float f = fract((vS + across * vHalf * 0.9 - uTime * 2.2) / 2.4);
  float chev = smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(0.42, 0.5, f)) * (1.0 - head);
  vec3 col = mix(uColor, uLight, chev * 0.75 + head * 0.25);
  col = mix(col, vec3(0.06, 0.05, 0.04), outline * 0.85);
  float a = mix(0.62 + 0.3 * chev, 0.95, head);
  a = max(a, outline * 0.9) * smoothstep(0.0, 3.0, vS); // the tail fades in
  if (uStyle > 0.5 && uStyle < 1.5) {
    // sweep: a smooth ribbon, light at its spine, fading in from nothing at the tail; a pulse runs along it
    float t = vS / uLen;
    float pulse = smoothstep(0.0, 0.25, 1.0 - abs(fract(t * 1.5 - uTime * 0.35) - 0.5) * 2.0) * 0.25;
    col = mix(uColor, uLight, (1.0 - across) * 0.6 + pulse);
    col = mix(col, vec3(0.06, 0.05, 0.04), outline * 0.5);
    a = (0.15 + 0.8 * smoothstep(0.0, 0.85, t)) * (1.0 - smoothstep(0.75, 1.0, across) * 0.6);
  } else if (uStyle > 1.5) {
    chev = 0.0;
  }
  // the label, lettered along the body (texture u runs tail -> shoulder)
  if (uHasLabel > 0.5 && vS < uHead) {
    vec4 tl = texture2D(uLabel, vec2(vS / uHead, vV));
    col = mix(col, tl.rgb, tl.a);
    a = max(a, tl.a);
  }
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`

function OpArrow({ arrow, color, height, wl }: { arrow: Arrow; color: string; height: HeightFn; wl: number }) {
  const { l, lang } = useT()
  const { geo, len, headAt, mid, tip, width, westward } = useMemo(() => ribbon(arrow, height, wl), [arrow, height, wl])
  const text = arrow.label ? arrow.label[lang] : ''
  // a label lettered along a chevron arrow's body; sweeps and short arrows keep a floating label
  const labelTex = useMemo(() => (text && arrow.style === 'chevron' ? labelTexture(text, headAt, width, westward) : null), [text, arrow.style, headAt, width, westward])
  const mat = useMemo(() => {
    const c = arrow.kind === 'retreat' ? new THREE.Color(color).lerp(new THREE.Color('#e8e2d0'), 0.5) : new THREE.Color(color)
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
          uReveal: { value: 0 },
          uStyle: { value: STYLE[arrow.style] },
          uLabel: { value: null },
          uHasLabel: { value: 0 },
        },
      ]),
    })
  }, [arrow.kind, arrow.style, color, len, headAt])
  useEffect(() => {
    mat.uniforms.uLabel.value = labelTex
    mat.uniforms.uHasLabel.value = labelTex ? 1 : 0
    return () => labelTex?.dispose()
  }, [mat, labelTex])
  useEffect(() => () => void (geo.dispose(), mat.dispose()), [geo, mat])
  const ring = useRef<THREE.Mesh>(null)
  useFrame((_, dt) => {
    mat.uniforms.uTime.value += dt
    mat.uniforms.uReveal.value = Math.min(1, mat.uniforms.uReveal.value + dt / 1.6)
    if (ring.current) {
      const k = 1 + 0.12 * Math.sin(mat.uniforms.uTime.value * 3)
      ring.current.scale.setScalar(mat.uniforms.uReveal.value < 1 ? 0.001 : k)
    }
  })
  return (
    <group>
      <mesh geometry={geo} material={mat} renderOrder={3} frustumCulled={false} />
      {arrow.style === 'target' && (
        // the objective: a disc in the side's colour inside a dark ring
        <group position={[tip[0], tip[1] - 0.25, tip[2]]} rotation-x={-Math.PI / 2}>
          <mesh ref={ring} renderOrder={4}>
            <circleGeometry args={[width * 1.35, 40]} />
            <meshBasicMaterial color={color} transparent opacity={0.85} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
          <mesh renderOrder={5}>
            <ringGeometry args={[width * 1.35, width * 1.6, 40]} />
            <meshBasicMaterial color="#17110a" transparent opacity={0.85} depthWrite={false} side={THREE.DoubleSide} />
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

/** The draped arrow strip: 5 vertices across, a sample every ~0.4 units, a sharp shoulder at the head. */
function ribbon(arrow: Arrow, height: HeightFn, wl: number) {
  const W = (WIDTH[arrow.kind] / 2) * (arrow.style === 'sweep' ? 0.55 : 1)
  const pts = resample(catmullRom(arrow.path, 10), 0.4)
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const L = cum[cum.length - 1]
  const headLen = arrow.style === 'target' ? 0.001 : Math.min(W * (arrow.style === 'sweep' ? 3.2 : 2.6), L * 0.4)
  const headAt = L - headLen
  // stations: (index along pts, half width); the head shoulder is duplicated (body width, then head width)
  const st: { i: number; s: number; half: number }[] = []
  for (let i = 0; i < pts.length; i++) {
    const s = cum[i]
    if (s < headAt) st.push({ i, s, half: W * (0.55 + 0.45 * Math.min(1, s / (L * 0.35))) })
    else {
      if (!st.length || st[st.length - 1].s < headAt) st.push({ i, s: headAt, half: W }, { i, s: headAt, half: W * 2.1 })
      st.push({ i, s, half: W * 2.1 * Math.max(0, (L - s) / headLen) })
    }
  }
  const pos: number[] = []
  const aS: number[] = []
  const aV: number[] = []
  const aHalf: number[] = []
  const idx: number[] = []
  const y = (x: number, z: number) => Math.max(height(x, z), wl) + LIFT
  st.forEach(({ i, s, half }, k) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const nx = -(b[1] - a[1]) / tl
    const nz = (b[0] - a[0]) / tl
    for (let j = 0; j < 5; j++) {
      const v = j / 4
      const x = pts[i][0] + nx * (v - 0.5) * 2 * half
      const z = pts[i][1] + nz * (v - 0.5) * 2 * half
      pos.push(x, y(x, z), z)
      aS.push(s)
      aV.push(v)
      aHalf.push(Math.max(half, 0.3))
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
  geo.setIndex(idx)
  const m = pts[Math.floor(pts.length * 0.45)]
  const e = pts[pts.length - 1]
  return {
    geo,
    len: L,
    headAt,
    mid: [m[0], y(m[0], m[1]) + 1.2, m[1]] as [number, number, number],
    width: W,
    westward: pts[pts.length - 1][0] < pts[0][0],
    tip: [e[0], y(e[0], e[1]) + 0.6, e[1]] as [number, number, number],
  }
}

/**
 * The label texture for an arrow body: u runs tail -> shoulder (the body's length), v across. Text sits
 * in the full-width part, white with a dark edge; on a westward arrow it is turned so it reads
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
  let size = 68
  g.font = `italic 700 ${size}px "Noto Serif TC", "Songti TC", serif`
  const span = W * 0.6 // from 35% to 95% of the body: full width there
  const tw = g.measureText(text).width
  if (tw > span) {
    size = Math.floor((size * span) / tw)
    if (size < 32) return null
    g.font = `italic 700 ${size}px "Noto Serif TC", "Songti TC", serif`
  }
  const cx = W * 0.65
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
