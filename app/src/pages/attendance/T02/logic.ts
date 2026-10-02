
/**
 * T-2's remaining pure logic, lifted out of `../T02DailySheet.tsx` so the day-change rule
 * is testable without a DOM. NOTHING here imports React or calls a hook: these functions
 * decide, the page executes (mutations, focus visits, toasts).
 *
 * WHAT MOVED OUT (PD-673 R1, WS-E): the old `decideCommit` / `prefillDrafts` pair decided a
 * decimal-hours TEXT input — parse a number, compare it to `suggested_hours`, POST a
 * `seconds` body. None of that survives: a day is now a pair of CLOCKS, the write carries
 * `segments`, and a proposal is a list of pairs rather than a number of hours. The rules
 * that replaced them live in `../segment-rows.ts` (`segmentRowModel`, `toSegmentInputs`,
 * `draftOfSuggestion`), which T-2, T-3 and T-10 all share, and `app/test/pages/
 * t02-logic.spec.ts` is the spec over both files.
 */

// ── the day-key reset effect's rule ──────────────────────────────────────────

/**
 * Is the move `prevKey → nextKey` a change of day (keys are `${department}|${date}`)?
 * The FIRST department arriving (the catalogue landing after mount, `'' → id`) on the
 * same day is NOT a change: a sign confirmed while the catalogue was still loading
 * stays queued. Anything else discards the day's local facts.
 */
export function isDayChange(prevKey: string | null, nextKey: string): boolean {
  if (prevKey === null) return false // mount — everything is already at its initial value
  const [prevDept, prevDate] = prevKey.split('|')
  const nextDate = nextKey.split('|')[1]
  if (prevDept === '' && prevDate === nextDate) return false // '' → id on the same day
  return prevKey !== nextKey
}
