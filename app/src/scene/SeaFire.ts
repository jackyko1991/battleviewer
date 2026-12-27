import * as THREE from 'three'

const SHOTS = 360
const PUFFS = 420

/** What flies and burns in a fight on the river: volleys of fire arrows in an arc, and bursts of flame and smoke. */
export class SeaFire {
  readonly group = new THREE.Group()
  private now = 0
  private shot = 0
  private puff = 0
  private readonly shots: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private readonly puffs: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>

  constructor() {
    const instanced = (pos: number[], idx: number[], n: number, attrs: Record<string, number>) => {
      const g = new THREE.InstancedBufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      g.setIndex(idx)
      for (const [name, size] of Object.entries(attrs)) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(n * size).fill(name === 'aTime' ? -1e3 : 0), size).setUsage(THREE.DynamicDrawUsage))
      g.instanceCount = n
      return g
    }
    const material = (vertexShader: string, fragmentShader: string) =>
      new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uNow: { value: 0 } }, vertexShader, fragmentShader })
    const SEG = 6
    const pos: number[] = []
    const idx: number[] = []
    for (let i = 0; i <= SEG; i++) {
      pos.push(i / SEG, -1, 0, i / SEG, 1, 0)
      if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1)
    }
    this.shots = new THREE.Mesh(
      instanced(pos, idx, SHOTS, { aFrom: 3, aTo: 3, aTime: 2 }),
      material(
        /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 aFrom;
        attribute vec3 aTo;
        attribute vec2 aTime; // when it is loosed, how long it flies
        uniform float uNow;
        varying float vX;
        varying float vY;
        vec3 way(float q) {
          return mix(aFrom, aTo, q) + vec3(0.0, 1.1 * length(aTo - aFrom) * q * (1.0 - q), 0.0);
        }
        void main() {
          float h = (uNow - aTime.x) / aTime.y;
          vX = position.x;
          vY = position.y;
          float q = clamp(h - (1.0 - position.x) * 0.16, 0.0, 1.0);
          vec4 p = viewMatrix * vec4(way(q), 1.0);
          vec4 b = viewMatrix * vec4(way(min(q + 0.02, 1.02)), 1.0);
          vec2 t = normalize(b.xy - p.xy + 1e-6);
          p.xy += vec2(-t.y, t.x) * position.y * max(0.006, -p.z * 0.0013) * (0.35 + 0.65 * position.x);
          gl_Position = h < 0.0 || h > 1.16 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * p;
          #include <logdepthbuf_vertex>
        }`,
        /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying float vX;
        varying float vY;
        void main() {
          #include <logdepthbuf_fragment>
          vec3 c = mix(vec3(1.3, 0.28, 0.05), vec3(3.4, 1.9, 0.75), vX * vX);
          gl_FragColor = vec4(c, vX * vX * (1.0 - vY * vY * 0.7));
          #include <colorspace_fragment>
        }`,
      ),
    )
    this.puffs = new THREE.Mesh(
      instanced([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], [0, 1, 2, 0, 2, 3], PUFFS, { aAt: 4, aTime: 2, aWind: 2 }),
      material(
        /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aAt; // where, how big
        attribute vec2 aTime;
        attribute vec2 aWind;
        uniform float uNow;
        varying vec2 vQ;
        varying float vAge;
        varying float vSeed;
        void main() {
          vAge = (uNow - aTime.x) / aTime.y;
          vQ = position.xy;
          vSeed = fract(aAt.x * 7.13 + aTime.x * 3.7) * 6.28;
          vec4 w = vec4(aAt.xyz, 1.0);
          float far = clamp(distance(cameraPosition, w.xyz) / 20.0, 1.0, 3.0);
          float s = aAt.w * far;
          w.y += s * (0.35 + 2.6 * vAge);
          w.xz += aWind * vAge * vAge * s * 1.6;
          vec4 p = viewMatrix * w;
          p.xy += position.xy * s * (0.45 + 1.25 * sqrt(max(vAge, 0.0)));
          gl_Position = vAge < 0.0 || vAge > 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * p;
          #include <logdepthbuf_vertex>
        }`,
        /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec2 vQ;
        varying float vAge;
        varying float vSeed;
        void main() {
          #include <logdepthbuf_fragment>
          float a = atan(vQ.y, vQ.x);
          float r = length(vQ) * (1.0 + 0.12 * sin(a * 3.0 + vSeed) + 0.08 * sin(a * 7.0 - vSeed * 2.0));
          float body = smoothstep(1.0, 0.25, r);
          float hot = (1.0 - smoothstep(0.12, 0.5, vAge)) * smoothstep(0.85, 0.1, r);
          vec3 c = mix(vec3(0.16, 0.15, 0.14) + 0.14 * vAge, vec3(3.2, 1.35, 0.3), hot);
          gl_FragColor = vec4(c, body * max(hot, 0.5 * (1.0 - vAge) * smoothstep(0.0, 0.15, vAge)));
          #include <colorspace_fragment>
        }`,
      ),
    )
    for (const m of [this.shots, this.puffs]) {
      m.frustumCulled = false
      m.raycast = () => {}
      m.renderOrder = 6
      this.group.add(m)
    }
    this.group.visible = false
  }

  private set(m: THREE.Mesh, name: string, i: number, v: number[]) {
    const a = m.geometry.getAttribute(name) as THREE.InstancedBufferAttribute
    a.set(v, i * a.itemSize)
    a.needsUpdate = true
  }

  /** One arrow (or stone, or pot of fire) from here to there, `after` seconds from now. Returns when it lands. */
  loose(from: [number, number, number], to: [number, number, number], after = 0): number {
    const i = this.shot++ % SHOTS
    const flight = 0.9 + 0.16 * Math.hypot(to[0] - from[0], to[2] - from[2])
    this.set(this.shots, 'aFrom', i, from)
    this.set(this.shots, 'aTo', i, to)
    this.set(this.shots, 'aTime', i, [this.now + after, flight])
    return after + flight
  }

  burst(at: [number, number, number], size: number, last: number, wind: { x: number; y: number }, after = 0) {
    const i = this.puff++ % PUFFS
    this.set(this.puffs, 'aAt', i, [...at, size])
    this.set(this.puffs, 'aTime', i, [this.now + after, last])
    this.set(this.puffs, 'aWind', i, [wind.x, wind.y])
  }

  tick(dt: number, fighting: boolean) {
    this.now += dt
    this.group.visible = fighting
    this.shots.material.uniforms.uNow.value = this.puffs.material.uniforms.uNow.value = this.now
  }

  /** Clears the air when the scene changes. */
  clear() {
    for (const m of [this.shots, this.puffs]) {
      const a = m.geometry.getAttribute('aTime') as THREE.InstancedBufferAttribute
      a.array.fill(-1e3)
      a.needsUpdate = true
    }
  }

  dispose() {
    for (const m of [this.shots, this.puffs]) {
      m.geometry.dispose()
      m.material.dispose()
    }
  }
}
