import { Hours, MANUAL_ENTRY_MAX_SECONDS, type SecondsObject } from '@tajwal/contracts'

/**
 * The hours-draft parser T-1's F2 editor, T-2's cell commit and modal, and T-3's
 * editor all shared as four hand-copied try/catch + range-check blocks — one home.
 * The conversion itself stays the one sanctioned path (`Hours.fromDecimalHours`,
 * never `Number()`/`parseFloat()` — INV-5, CONVENTIONS §6); what is shared here is
 * the parse AND the 0..24h range check, with the two Arabic refusal strings as named
 * exports so a spec asserts the exact wording a user reads.
 */

/** The unparsable-text refusal (e.g. «abc») — byte-identical across T-1/T-2/T-3. */
export const HOURS_INVALID_AR = 'قيمة ساعات غير صالحة — أدخل وقتاً عشرياً مثل 8 أو 7.5'
/** The out-of-range refusal (negative, or past `MANUAL_ENTRY_MAX_SECONDS` = 24h). */
export const HOURS_RANGE_AR = 'القيمة يجب أن تكون بين 0 و 24 ساعة'

export type HoursDraftResult = { ok: true; seconds: SecondsObject } | { ok: false; error: string }

/**
 * Parse a typed decimal-hours draft into `{ seconds }`. `ok: false` carries the
 * Arabic refusal; how it is surfaced (a draft error, a flash, a modal error) is each
 * page's own affair.
 */
export function parseHoursDraft(text: string): HoursDraftResult {
  let seconds: SecondsObject
  try {
    // The one sanctioned conversion — never Number()/parseFloat on an hours value.
    seconds = Hours.fromDecimalHours(text).toJSON()
  } catch {
    return { ok: false, error: HOURS_INVALID_AR }
  }
  if (seconds.seconds < 0 || seconds.seconds > MANUAL_ENTRY_MAX_SECONDS) {
    return { ok: false, error: HOURS_RANGE_AR }
  }
  return { ok: true, seconds }
}
