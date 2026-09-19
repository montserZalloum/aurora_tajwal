/**
 * P6-T06's own seam (phase-6 spec §2.8, PD-450): re-exports the now-real
 * `resolveActiveDelegations` from `delegation-resolution.ts`. This file used to
 * be the throwing stub (`P6-T02a`'s "same throwing-stub idiom as `surfaces/
 * workflow/not-implemented.ts`'s `owedBy`") kept separate from `index.ts` so
 * `kernel/iam`'s barrel never had to change shape while the body was still
 * owed; the indirection stays now that the body has landed, so a caller that
 * already imports through `index.ts` sees no difference.
 */
export { resolveActiveDelegations } from './delegation-resolution.js'
