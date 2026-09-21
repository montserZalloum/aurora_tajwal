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
 * whole 2026 calendar is seeded unconfirmed.
 *
 * CONFIRMATION IS PER BLOCK, NEVER PER CALENDAR (A-8 redesign, 21 Sep 2026; migration
 * 0610). A block — the rows sharing a `block_id`, or the single row whose `block_id` is
 * NULL — is confirmed or unconfirmed as ONE unit by an explicit act (`POST
 * /holidays/confirm`, `POST /holidays/unconfirm`, each bulk-native) that stamps
 * `confirmed_at`/`confirmed_by` on every member in one transaction and writes one
 * `audit_event` per row with action `confirm`/`unconfirm`. The calendar's status is
 * DERIVED from its active blocks (`HolidayCalendarRow.confirmation_status`) and stored
 * nowhere. Confirmation is a governance fact, not a payroll switch: the payroll effect
 * (`pattern_day.day_kind`) is bound on create and reverted on archive whatever the
 * confirmation state, and confirmation never locks a holiday — only PAID payroll does
 * (`HolidayInPaidPayroll`, `HolidayImpact`).
 */

export const BILLING_TREATMENTS = ['as_worked', 'as_holiday', 'not_billed'] as const
export type BillingTreatment = (typeof BILLING_TREATMENTS)[number]

export const createHolidayCalendarSchema = z.object({
  year: z.int().min(2000).max(2100),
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

/**
 * `PUT /holidays/{id}` — the same shape as create. Confirmation is NOT here: an edit
 * keeps the block's confirmation state as it is (no silent flips), and only the two
 * explicit actions below move it.
 */
export const updateHolidaySchema = createHolidaySchema
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>

/**
 * `POST /holidays/confirm` and `POST /holidays/unconfirm` — one shape for both. Any
 * member id selects its WHOLE block; ids of the same block may repeat. All-or-nothing:
 * one block refused (`HolidayInPaidPayroll` on unconfirm) refuses the request. A block
 * already in the target state is skipped, without a write and without an audit row.
 */
export const holidayConfirmationSchema = z.object({
  holiday_ids: z.array(id).min(1).max(500),
})
export type HolidayConfirmationInput = z.infer<typeof holidayConfirmationSchema>

/** The response of both confirmation routes: every member of every touched block. */
export type HolidayConfirmationResponse = {
  rows: HolidayRow[]
}

/**
 * How far a change to a holiday block has already travelled — the warning the UI shows
 * before an edit, an archive or an unconfirm, and the detail payload of
 * `HolidayInPaidPayroll`. Ordered: each tier includes everything below it.
 *
 *   `none`            no live pattern carries a `public_holiday` day on any block date
 *   `rosters`         `pattern_day` rows were converted (affected_pattern_count > 0)
 *   `calculations`    `day_classification` rows exist for a block date
 *   `payroll_unpaid`  a payslip (status ≠ settled) exists in a block month for an affected contract
 *   `payroll_paid`    a SETTLED payslip exists in a block month for an affected contract → locked
 */
export const HOLIDAY_IMPACT_TIERS = [
  'none',
  'rosters',
  'calculations',
  'payroll_unpaid',
  'payroll_paid',
] as const
export type HolidayImpactTier = (typeof HOLIDAY_IMPACT_TIERS)[number]

/** `GET /holidays/{id}/impact` — computed over the whole block of `{id}`, live, never stored. */
export type HolidayImpact = {
  block_id: string | null
  holiday_ids: string[]
  dates: string[]
  tier: HolidayImpactTier
  /** Live patterns carrying a `public_holiday` day on any block date. */
  affected_pattern_count: number
  /** Employment contracts assigned on a block date to a live pattern in the legal entity. */
  affected_contract_count: number
  /** `day_classification` rows dated inside the block for affected contracts. */
  classified_day_count: number
  /** Payslips of affected contracts whose `period_ref` is a block month, by payment state. */
  unpaid_payslip_count: number
  paid_payslip_count: number
  /** The `YYYY-MM` months with a settled payslip — what the lock is about. */
  paid_period_refs: string[]
  /** `tier === 'payroll_paid'`: edits, archival and unconfirmation are refused. */
  locked: boolean
}

/**
 * `GET /holidays/impact?calendar_id=&dates=` — the impact of the dates a block WOULD occupy,
 * before any row exists: the new-holiday form asks it so a date inside PAID payroll is
 * refused on screen before `POST /holidays` refuses it (`HolidayInPaidPayroll`), and a
 * six-day block is checked as one whole rather than day by day. `dates` is comma-separated
 * on the wire (`2026-05-25,2026-05-26`) and an array here.
 */
export const holidayDateImpactQuerySchema = z.strictObject({
  calendar_id: id,
  dates: z.preprocess(
    (value) => (typeof value === 'string' ? value.split(',').map((part) => part.trim()).filter(Boolean) : value),
    z.array(dateString).min(1).max(31),
  ),
})
export type HolidayDateImpactQuery = z.infer<typeof holidayDateImpactQuerySchema>

export const HOLIDAY_CALENDAR_CONFIRMATION_STATUSES = ['unconfirmed', 'partial', 'confirmed'] as const
export type HolidayCalendarConfirmationStatus = (typeof HOLIDAY_CALENDAR_CONFIRMATION_STATUSES)[number]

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
  /**
   * The block's confirmation — identical on every member of a block, written together.
   * `null` = unconfirmed. `confirmed_by` is the `user_account.id` that confirmed;
   * `confirmed_by_display_name` its display name at read time (the human-names programme).
   */
  confirmed_at: string | null
  confirmed_by: string | null
  confirmed_by_display_name: string | null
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
  /**
   * DERIVED from the calendar's ACTIVE blocks (archived rows do not count), never stored:
   * `unconfirmed` when no block is confirmed (including a calendar with no holidays),
   * `partial` when some are, `confirmed` when every one is.
   */
  confirmation_status: HolidayCalendarConfirmationStatus
  /** Active blocks (a six-day Eid run is ONE), and how many of them are confirmed. */
  block_count: number
  confirmed_block_count: number
  /** Active DAYS (rows) — the old `holiday_count`, unchanged. */
  holiday_count: number
  created_by: string | null
  created_at: string
}
