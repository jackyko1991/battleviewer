import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import type { HeightFn } from '../engine/terrain'

/** Fixed cameras for before/after captures: target x, z, distance, pitch and yaw (as phase.camera). */
const VIEWS = {
  overview: [0, 10, 170, 45, 0],
  river: [50, 4, 42, 27, 200],
  wall: [11.2, 7, 6, 18, 75],
  city: [3, 10, 14, 30, 40],
  hill: [-22, 52, 9, 16, 30],
  moat: [11.6, 7.2, 6, 24, 25],
  bridge: [-2, 0, 6, 22, 60],
  village: [14, 7.5, 6, 24, 60],
  army: [18, 9, 7, 24, 300],
  close: [-22, 16, 6, 16, 20],
  shore: [22, -9, 9, 35, 30],
} as const
export type DevView = keyof typeof VIEWS

/**
 * Development only: `__bv.view('river')` jumps to a fixed camera; `await __bv.bench()` renders frames
 * back to back and waits for the GPU at the end, so the result does not depend on vsync or tab throttling.
 */
export function DevViews({ height }: { height: HeightFn }) {
  const get = useThree((s) => s.get)
  useEffect(() => {
    const view = (name: DevView) => look(...(VIEWS[name] as readonly [number, number, number, number, number]))
    /** Looks at a place on the map from `dist` away; pitch and yaw in degrees. */
    const look = (x: number, z: number, dist: number, pitch: number, yaw: number) => {
      const { camera, controls } = get()
      const c = controls as unknown as { target: THREE.Vector3; update: () => void; dispatchEvent: (e: { type: string }) => void }
      const p = THREE.MathUtils.degToRad(pitch)
      const y = THREE.MathUtils.degToRad(yaw)
      c.dispatchEvent({ type: 'start' }) // cancels the phase glide
      c.target.set(x, height(x, z), z)
      camera.position.set(x + Math.sin(y) * Math.cos(p) * dist, c.target.y + Math.sin(p) * dist, z + Math.cos(y) * Math.cos(p) * dist)
      c.update()
    }
    const sync = () => {
      const ctx = get().gl.getContext()
      ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, new Uint8Array(4)) // waits for the GPU
    }
    const bench = (name?: DevView, n = 30) => {
      const { gl, advance } = get()
      if (name) view(name)
      for (let i = 0; i < 8; i++) advance(performance.now())
      sync()
      // the wait itself takes a fixed time whatever was drawn (Chrome holds it to the display's refresh), so
      // it is measured, taken off, and spread over many frames
      const w0 = performance.now()
      for (let i = 0; i < 4; i++) sync()
      const wait = (performance.now() - w0) / 4
      const auto = gl.info.autoReset
      gl.info.autoReset = false // count every pass of the composer, not just the last
      gl.info.reset()
      const t0 = performance.now()
      for (let i = 0; i < n; i++) advance(performance.now())
      sync()
      const ms = (performance.now() - t0 - wait) / n
      const { calls, triangles } = gl.info.render
      gl.info.autoReset = auto
      const size = gl.getDrawingBufferSize(new THREE.Vector2())
      return { view: name, ms: +ms.toFixed(1), wait: +wait.toFixed(1), fps: Math.round(1000 / ms), calls: Math.round(calls / n), mtris: +(triangles / n / 1e6).toFixed(2), size: `${size.x}x${size.y}` }
    }
    const w = window as unknown as { __bv?: unknown }
    w.__bv = { height, view, look, bench, all: () => (Object.keys(VIEWS) as DevView[]).map((v) => bench(v)), get }
    return () => {
      delete w.__bv
    }
  }, [get, height])
  return null
}
