import { MapControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { MapControls as MapControlsImpl } from 'three-stdlib'
import type { HeightFn } from '../engine/terrain'
import type { Phase } from '../schema/battle'

/**
 * RTS camera: MapControls (pan / rotate / zoom) + WASD/arrow keys, and a
 * cinematic glide to each phase's camera shot. Any user input cancels the glide.
 */
export function CameraRig({ phase, height }: { phase: Phase; height: HeightFn }) {
  const controls = useRef<MapControlsImpl>(null!)
  const camera = useThree((s) => s.camera)
  const keys = useRef(new Set<string>())
  const anim = useRef<{ t: number; fromP: THREE.Vector3; fromT: THREE.Vector3; toP: THREE.Vector3; toT: THREE.Vector3 } | null>(
    null,
  )
  const tmp = useMemo(() => ({ f: new THREE.Vector3(), r: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }), [])

  useEffect(() => {
    const { target, distance, pitch, yaw } = phase.camera
    const ty = height(target[0], target[1])
    const toT = new THREE.Vector3(target[0], ty, target[1])
    const pr = (pitch * Math.PI) / 180
    const yr = (yaw * Math.PI) / 180
    const horiz = distance * Math.cos(pr)
    const toP = new THREE.Vector3(toT.x + Math.sin(yr) * horiz, ty + distance * Math.sin(pr), toT.z + Math.cos(yr) * horiz)
    const c = controls.current
    if (!c) {
      camera.position.copy(toP)
      return
    }
    anim.current = { t: 0, fromP: camera.position.clone(), fromT: c.target.clone(), toP, toT }
  }, [phase, camera, height])

  useEffect(() => {
    const c = controls.current
    const cancel = () => (anim.current = null)
    c?.addEventListener('start', cancel)
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      keys.current.add(e.key.toLowerCase())
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())) cancel()
    }
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase())
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      c?.removeEventListener('start', cancel)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  useFrame((_, dt) => {
    const c = controls.current
    if (!c) return
    const a = anim.current
    if (a) {
      a.t = Math.min(1, a.t + dt / 1.8)
      const e = a.t < 0.5 ? 4 * a.t ** 3 : 1 - (-2 * a.t + 2) ** 3 / 2
      camera.position.lerpVectors(a.fromP, a.toP, e)
      c.target.lerpVectors(a.fromT, a.toT, e)
      if (a.t >= 1) anim.current = null
    }
    const k = keys.current
    if (k.size) {
      const dist = camera.position.distanceTo(c.target)
      const speed = dist * 0.9 * dt
      tmp.f.subVectors(c.target, camera.position).setY(0).normalize()
      tmp.r.crossVectors(tmp.f, tmp.up)
      const move = new THREE.Vector3()
      if (k.has('w') || k.has('arrowup')) move.add(tmp.f)
      if (k.has('s') || k.has('arrowdown')) move.sub(tmp.f)
      if (k.has('d') || k.has('arrowright')) move.add(tmp.r)
      if (k.has('a') || k.has('arrowleft')) move.sub(tmp.r)
      if (move.lengthSq() > 0) {
        move.normalize().multiplyScalar(speed)
        camera.position.add(move)
        c.target.add(move)
      }
    }
    c.update()
  })

  return (
    <MapControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.12}
      minDistance={8}
      maxDistance={260}
      maxPolarAngle={1.32}
      screenSpacePanning={false}
    />
  )
}
