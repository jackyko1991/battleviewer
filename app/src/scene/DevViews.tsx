import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import type { HeightFn } from '../engine/terrain'

/** Fixed cameras for before/after captures: target x, z, distance, pitch and yaw (as phase.camera). */
const VIEWS = {
  overview: [0, 10, 170, 45, 0],
  river: [50, 4, 42, 27, 200],
  wall: [9.5, 7, 7, 20, 75],
  hill: [-22, 52, 26, 22, 30],
  bridge: [-2, 0, 11, 24, 60],
  close: [-22, 16, 4, 16, 20],
} as const
export type DevView = keyof typeof VIEWS

/**
 * Development only: `__bv.view('river')` jumps to a fixed camera; `await __bv.bench()` renders frames
 * back to back, waiting for the GPU each time, so the result does not depend on vsync or tab throttling.
 */
export function DevViews({ height }: { height: HeightFn }) {
  const get = useThree((s) => s.get)
  useEffect(() => {
    const view = (name: DevView) => {
      const { camera, controls } = get()
      const c = controls as unknown as { target: THREE.Vector3; update: () => void; dispatchEvent: (e: { type: string }) => void }
      const [x, z, dist, pitch, yaw] = VIEWS[name]
      const p = THREE.MathUtils.degToRad(pitch)
      const y = THREE.MathUtils.degToRad(yaw)
      c.dispatchEvent({ type: 'start' }) // cancels the phase glide
      c.target.set(x, height(x, z), z)
      camera.position.set(x + Math.sin(y) * Math.cos(p) * dist, c.target.y + Math.sin(p) * dist, z + Math.cos(y) * Math.cos(p) * dist)
      c.update()
    }
    const frame = () => {
      const { gl, advance } = get()
      advance(performance.now())
      const ctx = gl.getContext()
      ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, new Uint8Array(4)) // waits for the GPU
    }
    const bench = (name?: DevView, n = 30) => {
      const { gl } = get()
      if (name) view(name)
      for (let i = 0; i < 8; i++) frame()
      const auto = gl.info.autoReset
      gl.info.autoReset = false // count every pass of the composer, not just the last
      gl.info.reset()
      const t0 = performance.now()
      for (let i = 0; i < n; i++) frame()
      const ms = (performance.now() - t0) / n
      const { calls, triangles } = gl.info.render
      gl.info.autoReset = auto
      const size = gl.getDrawingBufferSize(new THREE.Vector2())
      return { view: name, ms: +ms.toFixed(1), fps: Math.round(1000 / ms), calls: Math.round(calls / n), mtris: +(triangles / n / 1e6).toFixed(2), size: `${size.x}x${size.y}` }
    }
    const w = window as unknown as { __bv?: unknown }
    w.__bv = { view, bench, all: () => (Object.keys(VIEWS) as DevView[]).map((v) => bench(v)), get }
    return () => {
      delete w.__bv
    }
  }, [get, height])
  return null
}
