import type { ClassificationIncompleteDetails } from '@tajwal/contracts'

/**
 * WHY A DAY IS A GAP, in end-user Arabic — the ONE vocabulary for it.
 *
 * `ClassificationIncompleteDetails['gaps'][number]['gap']` has three kinds, and the two screens
 * that show a refusal (P-2 payroll start, B-1 billing run) both used to render a two-way
 * ternary: `gap === 'missing' ? 'ناقص' : 'قديم'`. PD-673 R10 added the third kind, and a
 * two-way ternary is what silently mislabels it: an unassessed DAY fell through to «قديم»,
 * which says the classification is out of date. It is not. Nobody classified anything, because
 * there is nothing to classify — the roster asked for attendance that was never recorded and
 * never decided. Three copies of one vocabulary is three chances to disagree, so the map lives
 * here and both screens import it, exactly as `segment-origin.ts` does for `SegmentOrigin`.
 *
 * The TONE follows the remedy, not the severity: `unassessed_day` is amber like `missing`
 * because both are resolved by recording or resolving a day, and it is the only kind whose row
 * carries a `message_ar` — the server states the instruction for that person and that date
 * (record attendance, or resolve the day / configure the absence policy), so a screen shows it
 * rather than inventing its own advice per row.
 */
export type ClassificationGapKind = ClassificationIncompleteDetails['gaps'][number]['gap']

export const CLASSIFICATION_GAP_LABEL_AR: Record<ClassificationGapKind, string> = {
  missing: 'ناقص',
  stale: 'قديم',
  unassessed_day: 'يوم دوام لم يُحسم',
}

export const CLASSIFICATION_GAP_TONE_AR: Record<ClassificationGapKind, 'amber' | 'red'> = {
  missing: 'amber',
  stale: 'red',
  unassessed_day: 'amber',
}
