import clsx, { type ClassValue } from 'clsx'

/** Tailwind class joiner. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

/** Stable pseudo-random generator so fake data never reshuffles between renders. */
export function seeded(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13; s >>>= 0
    s ^= s >> 17
    s ^= s << 5; s >>>= 0
    return s / 4294967296
  }
}

export function pick<T>(rnd: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rnd() * arr.length) % arr.length]
}
