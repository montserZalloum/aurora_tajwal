/**
 * Deterministic pseudo-randomness for the reference dataset (PD-7).
 *
 * Moved verbatim from `app/src/lib/utils.ts` in P0-T01. The prototype re-exports
 * these from there so nothing under `app/src/pages` changes. Determinism is the
 * point: the client recognises the same 650 names, sites and magnitudes on every
 * run, and the seeds, the tests and the unwired screens share one dataset.
 */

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
  return arr[Math.floor(rnd() * arr.length) % arr.length] as T
}
