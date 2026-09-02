import clsx, { type ClassValue } from 'clsx'

/** Tailwind class joiner. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

/**
 * `seeded` and `pick` moved to `packages/seed-data` in P0-T01 (PD-7) — the API
 * seeds and the test cohort source need the same deterministic dataset. Re-exported
 * here so existing page imports keep working.
 */
export { seeded, pick } from '@tajwal/seed-data'
