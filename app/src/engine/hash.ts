/** Deterministic pseudo-random in [-0.5, 0.5]. */
export function hash(x: number): number {
  const s = Math.sin(x * 127.1) * 43758.5453
  return s - Math.floor(s) - 0.5
}
