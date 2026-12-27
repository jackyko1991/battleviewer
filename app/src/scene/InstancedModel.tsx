import { useGLTF } from '@react-three/drei'
import { Suspense, useLayoutEffect, useMemo, useState, useEffect, type ReactNode } from 'react'
import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

/**
 * Real models from the Blender pipeline (pipeline/normalize_assets.py). The pipeline writes
 * assets/models/manifest.json; a model is used only if it is listed there, so a battle renders
 * with procedural geometry until its models exist (tests and CI never need them).
 */
export type ModelInfo = { category: string; height: number; footprint: [number, number]; tris_after: number; bytes_after: number }
type Manifest = Record<string, ModelInfo>

const BASE = `${import.meta.env.BASE_URL}assets/models/`
const DRACO = `${import.meta.env.BASE_URL}draco/` // decoder served by the site, not a CDN

let manifestPromise: Promise<Manifest> | null = null
function loadManifest(): Promise<Manifest> {
  manifestPromise ??= fetch(`${BASE}manifest.json`)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
  return manifestPromise
}

/** The model manifest: null while loading, {} if there is none. */
export function useModelManifest(): Manifest | null {
  const [m, setM] = useState<Manifest | null>(null)
  useEffect(() => {
    let live = true
    loadManifest().then((x) => live && setM(x))
    return () => {
      live = false
    }
  }, [])
  return m
}

/** One placed copy: position (ground point), Y rotation, uniform scale, optional tint. */
export type Instance = { x: number; y: number; z: number; rot?: number; scale?: number; tint?: THREE.ColorRepresentation }

/**
 * Every mesh of a .glb drawn as one InstancedMesh (one draw call per material), with the model's
 * own PBR material. A per-instance tint multiplies the base colour (keep it pale for a subtle
 * shift: the roughness and normal maps are untouched).
 */
function InstancedGlb({ name, instances, castShadow = true, receiveShadow = true }: { name: string; instances: Instance[]; castShadow?: boolean; receiveShadow?: boolean }) {
  const gltf = useGLTF(`${BASE}${name}.glb`, DRACO)
  const parts = useMemo(() => {
    const out: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = []
    gltf.scene.updateMatrixWorld(true)
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      // bake the node transform (the pipeline exports identity nodes, but be safe)
      const geometry = m.geometry.clone().applyMatrix4(m.matrixWorld)
      const mats = Array.isArray(m.material) ? m.material : [m.material]
      for (const mat of mats) out.push({ geometry, material: mat.clone() })
    })
    return out
  }, [gltf])
  useEffect(() => () => parts.forEach((p) => (p.geometry.dispose(), p.material.dispose())), [parts])
  return (
    <>
      {parts.map((p, i) => (
        <InstancedPart key={i} geometry={p.geometry} material={p.material} instances={instances} castShadow={castShadow} receiveShadow={receiveShadow} />
      ))}
    </>
  )
}

function InstancedPart({ geometry, material, instances, castShadow, receiveShadow }: { geometry: THREE.BufferGeometry; material: THREE.Material; instances: Instance[]; castShadow: boolean; receiveShadow: boolean }) {
  const mesh = useMemo(() => new THREE.InstancedMesh(geometry, material, Math.max(1, instances.length)), [geometry, material, instances.length])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    const s = new THREE.Vector3()
    const p = new THREE.Vector3()
    const c = new THREE.Color()
    instances.forEach((it, i) => {
      q.setFromAxisAngle(up, it.rot ?? 0)
      s.setScalar(it.scale ?? 1)
      p.set(it.x, it.y, it.z)
      mesh.setMatrixAt(i, m.compose(p, q, s))
      mesh.setColorAt(i, c.set(it.tint ?? 0xffffff))
    })
    mesh.count = instances.length
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [mesh, instances])
  useEffect(() => () => mesh.dispose(), [mesh])
  return <primitive object={mesh} castShadow={castShadow} receiveShadow={receiveShadow} />
}

/**
 * A pipeline model if the manifest lists `name`, else `fallback` (the procedural geometry).
 * `instances` receives the model's info (height and footprint in game units) so callers can fit
 * it, e.g. scale a house to its lot.
 */
export function ModelOr({ name, instances, fallback, castShadow, receiveShadow }: { name: string; instances: (info: ModelInfo) => Instance[]; fallback: ReactNode; castShadow?: boolean; receiveShadow?: boolean }) {
  const manifest = useModelManifest()
  const info = manifest?.[name]
  const list = useMemo(() => (info ? instances(info) : []), [info, instances])
  if (!info) return <>{fallback}</>
  // nothing while the model loads (a second copy of the fallback would remount its meshes)
  return (
    <Suspense fallback={null}>
      <InstancedGlb name={name} instances={list} castShadow={castShadow} receiveShadow={receiveShadow} />
    </Suspense>
  )
}

/* ------------------------------------------------------------------ */
/* Models as plain geometry, for callers that drive their own instances */
/* ------------------------------------------------------------------ */

let loader: GLTFLoader | null = null
const scenes = new Map<string, Promise<THREE.Group>>()
function loadScene(name: string) {
  if (!loader) {
    const draco = new DRACOLoader()
    draco.setDecoderPath(DRACO)
    loader = new GLTFLoader()
    loader.setDRACOLoader(draco)
  }
  let p = scenes.get(name)
  if (!p) {
    p = loader.loadAsync(`${BASE}${name}.glb`).then((g) => g.scene)
    scenes.set(name, p)
  }
  return p
}

/**
 * A model split into two merged geometries: `tinted` holds the parts whose material name starts
 * with "faction" (drawn white, so the instance colour is the side's colour), `fixed` everything
 * else with its material colour baked into a vertex colour attribute. The model is turned to face
 * -z (the procedural units' convention) and fitted by `fit` (scale, then a vertical offset).
 */
export type ModelParts = { tinted: THREE.BufferGeometry; fixed: THREE.BufferGeometry; info: ModelInfo }
export type Fit = (info: ModelInfo) => { s: number; y?: number }

/** The parts of model `name`, or null until it has loaded (or if the manifest does not list it). `fit` must be stable. */
export function useModelParts(name: string, fit: Fit): ModelParts | null {
  const manifest = useModelManifest()
  const info = manifest?.[name]
  const [parts, setParts] = useState<ModelParts | null>(null)
  useEffect(() => {
    if (!info) return
    let live = true
    loadScene(name).then(
      (scene) => live && setParts(splitModel(scene, info, fit(info))),
      () => {},
    )
    return () => {
      live = false
    }
  }, [name, info, fit])
  useEffect(
    () => () => {
      parts?.tinted.dispose()
      parts?.fixed.dispose()
    },
    [parts],
  )
  return parts
}

function splitModel(scene: THREE.Group, info: ModelInfo, { s, y = 0 }: { s: number; y?: number }): ModelParts {
  const place = new THREE.Matrix4()
    .makeRotationY(Math.PI)
    .premultiply(new THREE.Matrix4().makeScale(s, s, s))
    .premultiply(new THREE.Matrix4().makeTranslation(0, y, 0))
  const T = { pos: [] as number[], nor: [] as number[] }
  const F = { pos: [] as number[], nor: [] as number[], col: [] as number[] }
  const m = new THREE.Matrix4()
  scene.updateMatrixWorld(true)
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
    g.applyMatrix4(m.multiplyMatrices(place, mesh.matrixWorld))
    if (!g.attributes.normal) g.computeVertexNormals()
    const tinted = mat.name.startsWith('faction')
    const dst = tinted ? T : F
    const pa = g.attributes.position.array
    const na = g.attributes.normal.array
    for (let i = 0; i < pa.length; i++) {
      dst.pos.push(pa[i])
      dst.nor.push(na[i])
    }
    if (!tinted) {
      const c = mat.color ?? new THREE.Color(1, 1, 1)
      for (let i = 0; i < pa.length / 3; i++) F.col.push(c.r, c.g, c.b)
    }
    g.dispose()
  })
  const build = (d: { pos: number[]; nor: number[]; col?: number[] }) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(d.nor, 3))
    if (d.col) g.setAttribute('color', new THREE.Float32BufferAttribute(d.col, 3))
    g.computeBoundingSphere()
    return g
  }
  return { tinted: build(T), fixed: build(F), info }
}

/**
 * Models as plain parts one unit tall (or `per` wide), textures kept, for LodField: one list of parts per
 * name, or null until all have loaded.
 */
export function useSolidModels(names: string[], fit: 'height' | 'width' = 'height'): { geometry: THREE.BufferGeometry; material: THREE.Material }[][] | null {
  const manifest = useModelManifest()
  const [out, setOut] = useState<{ geometry: THREE.BufferGeometry; material: THREE.Material }[][] | null>(null)
  useEffect(() => {
    if (!manifest || !names.length || names.some((n) => !manifest[n])) return
    let live = true
    Promise.all(names.map(loadScene)).then(
      (scenes) => {
        if (!live) return
        setOut(
          scenes.map((scene, i) => {
            const info = manifest[names[i]]
            const k = 1 / (fit === 'height' ? info.height : info.footprint[0])
            const parts: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = []
            scene.updateMatrixWorld(true)
            scene.traverse((o) => {
              const m = o as THREE.Mesh
              if (!m.isMesh) return
              const geometry = m.geometry.clone().applyMatrix4(m.matrixWorld).scale(k, k, k)
              for (const mat of Array.isArray(m.material) ? m.material : [m.material]) parts.push({ geometry, material: mat })
            })
            return parts
          }),
        )
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [manifest, names, fit])
  return out
}
