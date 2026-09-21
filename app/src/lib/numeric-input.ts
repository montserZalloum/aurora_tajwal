/**
 * What a number field does with what the operator TYPED — before it becomes state.
 *
 * An Arabic keyboard produces ٠١٢٣٤٥٦٧٨٩ and the Arabic decimal separator ٫; a Persian
 * layout produces ۰…۹. Every formatter in the app emits Western digits (DS-51) and
 * every rate travels as a plain decimal string (INV-5), so the place to fold locale
 * digits is the keystroke, not the payload — the operator sees the field settle to
 * `3.5` as they type `٣٫٥`, and nothing downstream ever meets a locale digit.
 *
 * These are for INPUT only. Display goes through `format.ts`.
 */

const ARABIC_INDIC_ZERO = 0x0660 // ٠
const EXTENDED_ARABIC_INDIC_ZERO = 0x06f0 // ۰

/** Arabic-Indic and Extended Arabic-Indic digits → ASCII digits; ٫ → `.`; ٬ dropped. */
export function toAsciiDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - ARABIC_INDIC_ZERO))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - EXTENDED_ARABIC_INDIC_ZERO))
    .replace(/٫/g, '.')
    .replace(/٬/g, '')
}

/**
 * The value of a non-negative decimal field after a keystroke: locale digits folded,
 * then everything that is not a digit or the first `.` dropped. `type="text"` with
 * `inputMode="decimal"` plus this is what `type="number"` promises and cannot deliver
 * here — a number input swallows Arabic digits before React sees them, blanks its
 * value on a half-typed `2.`, and would hand back `Number` the exact strings INV-5
 * keeps whole.
 */
export function normalizeDecimalInput(raw: string): string {
  let seenDot = false
  let out = ''
  for (const ch of toAsciiDigits(raw)) {
    if (ch >= '0' && ch <= '9') out += ch
    else if (ch === '.' && !seenDot) { seenDot = true; out += ch }
  }
  return out
}
