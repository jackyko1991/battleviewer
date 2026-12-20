import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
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

  const composer = useMemo(() => {
    const c = new EffectComposer(gl)
    c.addPass(new RenderPass(scene, camera))
    const ao = new GTAOPass(scene, camera, 1, 1)
    ao.updateGtaoMaterial({ radius: 2.4, distanceExponent: 1.4, thickness: 2, scale: 1.25, samples: 16 })
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 })
    ao.blendIntensity = 1
    c.addPass(ao)
    c.addPass(new OutputPass())
    return c
  }, [gl, scene, camera])

  useEffect(() => {
    composer.setPixelRatio(gl.getPixelRatio())
    composer.setSize(size.width, size.height)
  }, [composer, gl, size])
  useEffect(() => () => composer.dispose(), [composer])

  useFrame(() => composer.render(), 1)
  return null
}
