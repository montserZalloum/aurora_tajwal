import { createHash } from 'node:crypto'

/**
 * The one shared shape every phase-3 "no real bytes behind this" document uses —
 * `p3/imports.ts`'s import-batch files and `p3/authorisations.ts`'s overtime-authorisation
 * PDFs, previously two byte-identical copies of the same two functions. Lifted here so the
 * shape is written once; each caller still supplies its OWN fully-qualified identity string
 * (`tajwal-seed:import-placeholder:…` vs `tajwal-seed:ot-authorization-placeholder:…`) and its
 * own size formula, so the two families of placeholder never collide on a digest and neither
 * loader's numbers move.
 */

/** A sha256-SHAPED placeholder: a real hash function over a FABRICATED identity string —
 *  never real bytes, never `Math.random()` — so the digest is identical on every re-seed.
 *  The caller's identity string is the whole input; this function adds nothing to it, so two
 *  callers using distinct prefixes never collide. */
export function placeholderSha256(identity: string): string {
  return createHash('sha256').update(identity).digest('hex')
}

/** A plausible byte count for a placeholder that has no real bytes to measure — not
 *  load-bearing anywhere (no CHECK compares `size_bytes` against anything), just
 *  deterministic and not identical across a batch of placeholders. `base` is the fixed
 *  overhead, `perUnit` the marginal cost of one more `units` (a row, a page — the caller's
 *  own unit), matching each of the two callers' original formulas exactly. */
export function placeholderSizeBytes(base: number, perUnit: number, units: number): number {
  return base + units * perUnit
}
