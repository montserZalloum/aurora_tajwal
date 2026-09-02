/**
 * The completeness check and its cohort source (spec §2.4, P0-T12).
 *
 * Bodies live under `completeness/`: `checker.ts` (the check itself), `cohort-source.ts`
 * (SeedCohortSource), `candidates.ts` (shared ranking/merge plumbing), `br3-checks.ts`
 * (INV-16 / BR-3) and `additional-checks.ts` (the rest of spec §2.4's checklist).
 */
export { createPgCompletenessChecker as createCompletenessChecker } from './completeness/checker.js'
export { createSeedCohortSource } from './completeness/cohort-source.js'
