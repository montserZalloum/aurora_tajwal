import { z } from 'zod'
import { code, id, nameAr, nameEn, timeString } from '../common.js'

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
 * works from the handover to the window's end. A handover on either edge means the
 * incoming crew takes the whole shift and the outgoing crew gets nothing that day —
 * which is why Phosphate's evening patterns A2 and B2 have zero six-hour days all year
 * while the morning patterns A1 and B1 have all 58.
 */
export function boundarySplit(shift: {
  window_start: string
  window_end: string
  handover_moment: string | null
}): { outgoing_seconds: number; incoming_seconds: number; splits: boolean } {
  const nominal = offsetSeconds(shift.window_start, shift.window_end)
  if (shift.handover_moment === null) {
    return { outgoing_seconds: 0, incoming_seconds: nominal, splits: false }
  }
  const outgoing = offsetSeconds(shift.window_start, shift.handover_moment)
  if (outgoing === 0 || outgoing >= nominal) {
    return { outgoing_seconds: 0, incoming_seconds: nominal, splits: false }
  }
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
