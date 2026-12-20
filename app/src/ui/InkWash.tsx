import { useId } from 'react'
import { hash } from '../engine/hash'

/**
 * Procedural ink-wash (水墨) landscape used when a war has no public-domain artwork yet.
 * Layered mountain ridges, blurred and roughened with SVG turbulence.
 */
export function InkWash({ seed = 1, tint = '#5b6b58' }: { seed?: number; tint?: string }) {
  const id = useId().replace(/:/g, '')
  const layers = [0, 1, 2, 3]
  return (
    <svg className="inkwash" viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <filter id={`wash-${id}`} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed={seed} result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="9" />
          <feGaussianBlur stdDeviation="1.4" />
        </filter>
        <linearGradient id={`fade-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={tint} stopOpacity="0.85" />
          <stop offset="1" stopColor={tint} stopOpacity="0.05" />
        </linearGradient>
      </defs>
      <rect width="400" height="240" fill="#f1e8d4" />
      <circle cx={300 + hash(seed) * 60} cy="55" r="18" fill="#b5432f" opacity="0.55" filter={`url(#wash-${id})`} />
      {layers.map((l) => (
        <path
          key={l}
          d={ridge(seed + l * 17, 70 + l * 38, 55 - l * 9)}
          fill={`url(#fade-${id})`}
          opacity={0.25 + l * 0.2}
          filter={`url(#wash-${id})`}
        />
      ))}
    </svg>
  )
}

function ridge(seed: number, base: number, amp: number): string {
  let d = `M -10 ${base}`
  for (let x = -10; x <= 410; x += 20) {
    const y = base - Math.abs(Math.sin(x * 0.018 + seed) * amp) - hash(x + seed) * amp * 0.5
    d += ` L ${x} ${y.toFixed(1)}`
  }
  return d + ' L 410 260 L -10 260 Z'
}
