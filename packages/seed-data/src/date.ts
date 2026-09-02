/**
 * Calendar helpers the dataset needs. Moved from `app/src/lib/format.ts`
 * (which now re-exports them) so `packages/seed-data` does not depend on `app`.
 *
 * These are civil-calendar arithmetic, not business dates. Business dates are
 * computed in Asia/Amman by `api/src/platform/time.ts` (CONVENTIONS.md §3).
 */

export const daysInMonth = (year: number, month1: number) => new Date(year, month1, 0).getDate()

export const isoDay = (year: number, month1: number, day: number) =>
  `${year}-${String(month1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
