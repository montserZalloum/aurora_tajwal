import type { SegmentOrigin } from '@tajwal/contracts'

/**
 * WHERE A SEGMENT CAME FROM, in end-user Arabic — the ONE vocabulary for it.
 *
 * PD-673 R1: `origin` answers «who vouches for this person's time» (`segment.ts:22-25`)
 * and D2 requires an accepted roster suggestion to stay visibly «accepted by a
 * supervisor», never a device punch. A screen that renders the enum key
 * (`roster_suggestion_accepted`) or the pairing rule that produced the row
 * (`pairing_method` — the *how*) shows the reader an internal ref where the answer
 * should be, and the four screens that show segments (T-1, T-4, T-6, T-8 and the two
 * portals) each used to carry their own copy of this map. Four copies of one
 * vocabulary is four chances to disagree about the same word, so the map lives here
 * and every screen imports it.
 *
 * The words are plain end-user Arabic, deliberately not domain shorthand: a site
 * supervisor reads «من الجهاز» / «مصلح» / «يدوي» / «مقترح من الروستر — اعتمده المشرف».
 */
export const SEGMENT_ORIGIN_AR: Record<SegmentOrigin, string> = {
  device: 'من الجهاز',
  device_repaired: 'مصلح',
  supervisor_typed: 'يدوي',
  roster_suggestion_accepted: 'مقترح من الروستر — اعتمده المشرف',
}

/**
 * The label for an origin that arrived as a bare `string` — a row a screen reads off a
 * payload whose origin field is not narrowed by its schema. Falls back to the same
 * «مصدر آخر» the per-screen helpers used, so an unexpected fifth value still renders a
 * phrase instead of `undefined` (R7/R1 make a fifth origin a derivation bug, and the
 * screen must not be the thing that crashes on it).
 */
export function segmentOriginLabel(origin: string): string {
  return SEGMENT_ORIGIN_AR[origin as SegmentOrigin] ?? 'مصدر آخر'
}
