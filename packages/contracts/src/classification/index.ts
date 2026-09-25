/**
 * Classification contracts (phase 4) — the BR-1 buckets and their continuity at the
 * edge, the `DayInput` every source is handed, the closed vocabularies the 0400–0402
 * CHECKs list, the trace step kinds of spec §2.10, and the wire schemas of spec §4.
 *
 * ONE BARREL, re-exported wholesale from the package root the way
 * `attendance/index.ts` is, because the root barrel is hand-maintained and a file
 * that is not listed in it is invisible to every consumer without a compile error
 * to say so.
 *
 * NOTHING HERE PRICES. There is no `Money` in this module — no import, no type, no
 * value — and `api/test/gates/p4/dependency-law.spec.ts` scans this directory to
 * keep it that way. Durations are integer seconds; hours cross the wire as
 * decimal strings beside them (`bucketAmountSchema`), never as JS numbers.
 */
export * from './buckets.js'
export * from './day-input.js'
export * from './source.js'
export * from './requests.js'
export * from './trace-steps.js'
export * from './coverage.js'
export * from './api.js'
