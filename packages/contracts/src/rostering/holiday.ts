import { z } from 'zod'
import { dateString, id, nameAr } from '../common.js'
import { pageQuerySchema } from '../pagination.js'

const yearQuery = z.preprocess(
  (value) => (typeof value === 'string' && /^\d{4}$/.test(value) ? Number(value) : value),
  z.int().min(2000).max(2100),
)

export const listHolidayCalendarsQuerySchema = z.strictObject({
  year: yearQuery.optional(),
  ...pageQuerySchema.shape,
})
export type ListHolidayCalendarsQuery = z.infer<typeof listHolidayCalendarsQuerySchema>

export const listHolidaysQuerySchema = z.strictObject({
  id: id.optional(),
  calendar_id: id.optional(),
  year: yearQuery.optional(),
  ...pageQuerySchema.shape,
})
export type ListHolidaysQuery = z.infer<typeof listHolidaysQuerySchema>

/**
 * Holidays (BR-22, FR-FRI-11; phase-2 spec §1.4 and §2.6; case B7).
 *
 * A holiday is DATA, not a rule — one row PER DAY, with a block id grouping the multi-day
 * Eid runs and `length_days`/`day_index` on every member so A-8 can show «اليوم ٢ من ٤».
 * A single row carrying a length would have to be expanded by every reader that touched
 * it, and `UNIQUE (calendar_id, date)` is what stops two blocks overlapping.
 *
 * Every holiday exists on TWO LEVELS (FR-FRI-11): the internal payroll effect is binding —
 * a work day in the calendar becomes `public_holiday` and leaves المطلوب — and the
 * per-client BILLING recognition is a contract option. Case B7 is Golden treating the Eid
 * block as plain rest while Maint and Cementra mark it: two conventions on ONE calendar,
 * not two calendars.
 *
 * What the corpus actually shows, recorded here because the seed has to be honest about
 * it: ONE contiguous six-day block, 2026-05-25 to 2026-05-30, marked `PH` in every
 * PH-marking pattern of every May workbook. `gate.md` names «2026-05-27 block of 4» and
 * `HOLIDAYS_2026` covers only five of the six days — 2026-05-26 has no entry at all — so a
 * calendar built from either would regenerate May with the wrong المطلوب and could never
 * produce the 48 h Eid lump that six eight-hour days add up to. The customer has not
 * delivered the annual calendar («أنا ما حدّدت العطل بالسنة», third meeting §9), so the
 * whole 2026 calendar is seeded `unconfirmed`.
 */

export const BILLING_TREATMENTS = ['as_worked', 'as_holiday', 'not_billed'] as const
export type BillingTreatment = (typeof BILLING_TREATMENTS)[number]

export const createHolidayCalendarSchema = z.object({
  year: z.int().min(2000).max(2100),
  unconfirmed: z.boolean().default(false),
})
export type CreateHolidayCalendarInput = z.infer<typeof createHolidayCalendarSchema>

export const createHolidaySchema = z
  .object({
    calendar_id: id,
    date: dateString,
    name_ar: nameAr,
    /** Set on every day of a multi-day block, null on a single day. The DB CHECKs the pair. */
    block_id: z.string().min(1).max(64).nullable().default(null),
    length_days: z.int().min(1).max(31).default(1),
    day_index: z.int().min(1).max(31).default(1),
    unconfirmed: z.boolean().default(false),
  })
  .superRefine((holiday, ctx) => {
    if (holiday.day_index > holiday.length_days) {
      ctx.addIssue({
        code: 'custom',
        message: 'day_index cannot exceed the block length',
        path: ['day_index'],
      })
    }
    if ((holiday.length_days === 1) !== (holiday.block_id === null)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a block of one day carries no block id, and a block of more than one day must ' +
          'carry the id that groups it',
        path: ['block_id'],
      })
    }
  })
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>

export const updateHolidaySchema = createHolidaySchema
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>

/** `PUT /holidays/{id}/recognition` — the A-8 matrix, one row per contract. */
export const putHolidayRecognitionSchema = z.object({
  recognitions: z
    .array(
      z.object({
        commercial_contract_id: id,
        recognised: z.boolean(),
        billing_treatment: z.enum(BILLING_TREATMENTS),
      }),
    )
    .min(1)
    .max(500),
})
export type PutHolidayRecognitionInput = z.infer<typeof putHolidayRecognitionSchema>

export type HolidayRow = {
  id: string
  calendar_id: string
  date: string
  name_ar: string
  block_id: string | null
  length_days: number
  day_index: number
  unconfirmed: boolean
  /** How many live patterns carry a `public_holiday` day on this date. A-8 shows it. */
  affected_pattern_count: number
  recognitions: readonly {
    commercial_contract_id: string
    recognised: boolean
    billing_treatment: BillingTreatment
  }[]
  created_by: string | null
  created_at: string
  archived_at: string | null
}

export type HolidayCalendarRow = {
  id: string
  legal_entity_id: string
  year: number
  unconfirmed: boolean
  holiday_count: number
  created_by: string | null
  created_at: string
}
