import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'

/**
 * Post-processing with three.js's own passes (no extra dependency):
 * ground-truth ambient occlusion (GTAO) darkens wall bases, eaves, gaps between houses and
 * the feet of trees and armies, so nothing looks like it floats; OutputPass then applies the
 * renderer's ACES tone mapping and sRGB output. Takes over rendering (useFrame priority 1).
 */
export function PostFX() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)

  const { composer, ao } = useMemo(() => {
    const c = new EffectComposer(gl)
    c.addPass(new RenderPass(scene, camera))
    const ao = new GTAOPass(scene, camera, 1, 1)
    ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.4, thickness: 2, scale: 1.25, samples: 8 })
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 })
    ao.blendIntensity = 1
    // three leaves only points and lines out of the pass; smoke, ribbons and arrows cast no occlusion either,
    // and their shaders do not run there, so they would show as raw geometry
    const pass = ao as unknown as { _overrideVisibility: () => void; _visibilityCache: THREE.Object3D[] }
    const base = pass._overrideVisibility.bind(ao)
    pass._overrideVisibility = () => {
      base()
      scene.traverseVisible((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined
        if (m && !Array.isArray(m) && m.transparent && !m.depthWrite) pass._visibilityCache.push(o)
      })
      for (const o of pass._visibilityCache) o.visible = false
    }
    c.addPass(ao)
    c.addPass(new OutputPass())
    return { composer: c, ao }
  }, [gl, scene, camera])

  useEffect(() => {
    composer.setPixelRatio(gl.getPixelRatio())
    composer.setSize(size.width, size.height)
  }, [composer, gl, size])
  useEffect(() => () => composer.dispose(), [composer])

  useFrame(({ controls }) => {
    // occlusion reaches a fixed share of the view, so it darkens eaves close up and wall feet from afar
    const t = (controls as unknown as { target?: THREE.Vector3 } | null)?.target
    if (t) ao.updateGtaoMaterial({ radius: THREE.MathUtils.clamp(camera.position.distanceTo(t) * 0.035, 0.05, 1.6) })
    composer.render()
  }, 1)
  return null
}
