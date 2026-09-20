import { z } from 'zod'
import { code, id, nameAr, nameEn, timeString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'

export const listShiftTypesQuerySchema = z.strictObject({
  site: id.optional(),
  include_retired: z.preprocess(
    (value) => (value === undefined ? undefined : value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value),
    z.boolean().default(false),
  ),
  ...pageQuerySchema.shape,
})
export type ListShiftTypesQuery = z.infer<typeof listShiftTypesQuerySchema>

/**
 * Shift types (FR-ROS-3a, phase-2 spec §1.1, migration `0200_rostering.sql`).
 *
 * A shift is a WINDOW and a HANDOVER MOMENT, and those two fields generate the boundary
 * day rather than a flag doing it:
 *
 *   06:00–18:00 handed over at 12:00 — strictly inside — splits **6 + 6**
 *   18:00–06:00 handed over at 18:00 — on the edge — transfers **whole**
 *   06:00–18:00 handed over at 10:00 gives **4 + 8**, with no code change anywhere
 *
 * That third line is the requirement. `FR-ROS-1` asks for "maximally configurable", and a
 * site that moves its handover has to need a configuration change and not a data
 * migration — which is why the prototype's `SH-D12` carrying `handover: '06:00'` was a
 * seed bug and not a generator bug: read literally it says the morning shift never splits,
 * and the whole Phosphate year would have generated without a single six-hour Sunday.
 *
 * `nominal_seconds` is derived from the window and is not a free field: the database
 * CHECKs that they agree, because `outgoing + incoming = nominal` is what makes a morning
 * block add up to 84 h from either end of it.
 */

export const createShiftTypeSchema = z
  .object({
    site_id: id.nullable().default(null),
    code,
    name_ar: nameAr,
    name_en: nameEn,
    window_start: timeString,
    window_end: timeString,
    /**
     * NULL = this shift always transfers whole. An eight-hour office day has no handover
     * and never splits; saying so explicitly is different from leaving it at the window's
     * start, which reads the same and means the same but hides the intent.
     */
    handover_moment: timeString.nullable().default(null),
  })
  .superRefine((shift, ctx) => {
    if (shift.window_start === shift.window_end) {
      ctx.addIssue({
        code: 'custom',
        message: 'a shift window of exactly 24 hours is a pattern, not a shift',
        path: ['window_end'],
      })
      return
    }
    if (shift.handover_moment === null) return
    const offset = offsetSeconds(shift.window_start, shift.handover_moment)
    const length = offsetSeconds(shift.window_start, shift.window_end)
    if (offset > length) {
      ctx.addIssue({
        code: 'custom',
        message:
          'the handover moment falls outside the shift window — a shift handed over to a ' +
          'crew that is not there yet',
        path: ['handover_moment'],
      })
    }
  })
export type CreateShiftTypeInput = z.infer<typeof createShiftTypeSchema>

/** A full-body replacement, like every other PUT in this package. */
export const updateShiftTypeSchema = createShiftTypeSchema
export type UpdateShiftTypeInput = z.infer<typeof updateShiftTypeSchema>

/**
 * Seconds from a window's start to a moment inside it, unrolled across midnight so an
 * evening shift starting 18:00 puts 06:00 at 43,200 and not at −43,200. The same
 * arithmetic as `shift_offset_seconds()` in 0200; both exist because R-1 shows the
 * resulting split live as the user types and the database refuses the row that disagrees.
 */
export function offsetSeconds(windowStart: string, at: string): number {
  const start = minutesOf(windowStart) * 60
  const moment = minutesOf(at) * 60
  return moment >= start ? moment - start : moment - start + 86_400
}

function minutesOf(hhmm: string): number {
  const [hours, minutes] = hhmm.split(':')
  return Number(hours) * 60 + Number(minutes)
}

/**
 * What a boundary day looks like for this shift — the arithmetic R-1 renders as
 * «06:00–18:00 @ 12:00 ⇒ 6 + 6» and «تحويل كامل», and the generator applies.
 *
 * The OUTGOING crew works from the window's start to the handover; the INCOMING crew
 * works from the handover to the window's end.
 *
 * THE TWO EDGES ARE MIRROR IMAGES, NOT THE SAME CASE (PD-92). This function's first
 * version collapsed them: a handover on EITHER edge returned «the incoming crew takes the
 * whole shift». That is right at the window's OWN START — 06:00 on a 06:00–18:00 shift,
 * where the arriving crew was always going to work the whole thing, and which is why
 * Phosphate's evening patterns A2 and B2 have zero six-hour days all year while A1 and B1
 * have all 58 — and exactly backwards at the window's OWN END, where nobody arrives inside
 * the window at all and the whole day belongs to the crew already working it. The
 * difference is invisible to any check on the TOTAL, because both answers preserve
 * `outgoing + incoming = nominal`; it is only visible in WHICH CREW IS CREDITED. That is
 * what makes it dangerous: it survives the closure the whole 403-day plan is validated by,
 * and it would have handed a flip's transition day to the wrong pattern — the precise
 * failure PD-69 and PD-71 exist to prevent.
 *
 * A 24-HOUR WINDOW is the other case a naive `offsetSeconds` gets wrong: `window_end`
 * equal to `window_start` reads as zero elapsed, where migration 0200's
 * `shift_type_nominal_matches_window` CHECK says 86,400. The schema anticipates the shift;
 * so does this.
 */
export function boundarySplit(shift: {
  window_start: string
  window_end: string
  handover_moment: string | null
}): { outgoing_seconds: number; incoming_seconds: number; splits: boolean } {
  // The 24-hour window, exactly as `shift_type_nominal_matches_window` states it (0200).
  const nominal =
    shift.window_end === shift.window_start ? 86_400 : offsetSeconds(shift.window_start, shift.window_end)

  // No handover: nobody hands anything over, so the crew working the window works all of
  // it. Modelled as the incoming side because that is the crew the day BEGINS with.
  if (shift.handover_moment === null) {
    return { outgoing_seconds: 0, incoming_seconds: nominal, splits: false }
  }

  const outgoing = offsetSeconds(shift.window_start, shift.handover_moment)

  // The window's own START: nothing is left behind, the arriving crew takes the whole day.
  if (outgoing <= 0) return { outgoing_seconds: 0, incoming_seconds: nominal, splits: false }
  // The window's own END: nobody arrives inside it, the leaving crew keeps the whole day.
  if (outgoing >= nominal) return { outgoing_seconds: nominal, incoming_seconds: 0, splits: false }

  return { outgoing_seconds: outgoing, incoming_seconds: nominal - outgoing, splits: true }
}

/** A row of `GET /shift-types`. `retired_at` rather than a delete (INV-10). */
export type ShiftTypeRow = {
  id: string
  legal_entity_id: string
  site_id: string | null
  code: string
  name_ar: string
  name_en: string | null
  window_start: string
  window_end: string
  crosses_midnight: boolean
  nominal_seconds: number
  handover_moment: string | null
  /** How many live patterns generate from a cycle that uses this shift. R-1 shows it. */
  usage_count: number
  retired_at: string | null
  created_by: string | null
  created_at: string
}
