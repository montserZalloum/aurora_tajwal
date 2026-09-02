/**
 * PD-7: the dataset itself now lives in `packages/seed-data`, shared with the
 * API seeds and the test cohort source. This file stays as the prototype's
 * import seam so nothing under `src/pages` changes while screens are wired
 * one by one (CONVENTIONS.md §6).
 */
export * from '@tajwal/seed-data'
