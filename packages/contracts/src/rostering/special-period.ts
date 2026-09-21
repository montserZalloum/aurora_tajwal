import { z } from 'zod'
import { dateString, id, nameAr, reasonText } from '../common.js'
import { Hours } from '../money.js'
import { pageQuerySchema } from '../pagination.js'

export const listSpecialPeriodsQuerySchema = z.strictObject({
  id: id.optional(),
  scope_ref: id.optional(),
  ...pageQuerySchema.shape,
})
export type ListSpecialPeriodsQuery = z.infer<typeof listSpecialPeriodsQuerySchema>

/**
 * Special periods (FR-ROS-5a, BR-17, PD-9; phase-2 spec §1.4 and §2.5).
 *
 * Special treatment is a dated WINDOW, not a month. «رمضان بيبلّش عندي في منتصف شهر
 * وبينتهي في منتصف الذي يليه» (third meeting §3.2): a calendar month may carry two
 * regimes, and المطلوب is therefore derived DAY BY DAY from whichever window is in force
 * on that day. Ramadan 2026 runs 18 February to 19 March and both months are affected.
 *
 * Two independent FACES. The payroll face is `(adjust_kind, adjust_value)` — the employee
 * is credited, and a reduced day still counts as a full day. The billing face resolves
 * through the client's `special_period_billing_face`, which a client may set to
 * `bill_original`: «لا دخل لي، أنا أحاسبكم على العشر ساعات». The gap between the two posts
 * as its own profitability line in phase 7, which only works if both faces are computable
 * now — hence `GET /required-hours?face=`.
 *
 * The ×0.75 is a SUGGESTED DEFAULT, not a rule. It is the ratio that reproduces both
 * reductions the corpus confirms — 12 → 9 and 8 → 6 — and R-8 pre-fills it. Every window
 * seeded for any other pattern length is flagged `unconfirmed` (س7), because a plausible
 * number nobody agreed to is how a suggestion becomes a policy.
 *
 * PD-64: the window is half-open `[valid_from, valid_to)` like every other dated row in
 * this schema. R-8 shows the inclusive last day by subtracting one, exactly as R-5 does.
 */

export const SPECIAL_PERIOD_SCOPE_KINDS = ['legal_entity', 'client', 'site', 'department'] as const
export type SpecialPeriodScopeKind = (typeof SPECIAL_PERIOD_SCOPE_KINDS)[number]
export const SPECIAL_PERIOD_SCOPE_KIND_LABEL_AR = {
  legal_entity: 'كيان قانوني',
  client: 'عميل',
  site: 'موقع',
  department: 'قسم',
} as const satisfies Record<SpecialPeriodScopeKind, string>

export const ADJUST_KINDS = ['explicit_hours', 'ratio'] as const
export type AdjustKind = (typeof ADJUST_KINDS)[number]
export const ADJUST_KIND_LABEL_AR = {
  explicit_hours: 'ساعات صريحة',
  ratio: 'نسبة',
} as const satisfies Record<AdjustKind, string>

/** A ratio or an hours value, as a decimal STRING — NUMERIC(10,4) does not survive a float. */
export const adjustValue = z
  .string()
  .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string with up to 4 places')

export const createSpecialPeriodSchema = z
  .object({
    scope_kind: z.enum(SPECIAL_PERIOD_SCOPE_KINDS),
    scope_ref: id,
    valid_from: dateString,
    /** Exclusive. Ramadan 2026 is `[2026-02-18, 2026-03-20)` and covers 19 March. */
    valid_to: dateString,
    /** null = every pattern in scope. The EXCLUDE COALESCEs it, so the two collide. */
    roster_pattern_id: id.nullable().default(null),
    adjust_kind: z.enum(ADJUST_KINDS),
    adjust_value: adjustValue,
    /** Set together or not at all: an override of the client's face for this one window. */
    billing_adjust_kind: z.enum(ADJUST_KINDS).nullable().default(null),
    billing_adjust_value: adjustValue.nullable().default(null),
    name_ar: nameAr,
    reason: reasonText.nullable().default(null),
    /** س7. True for every mapping outside the two the corpus confirms. */
    unconfirmed: z.boolean().default(false),
  })
  .superRefine((window, ctx) => {
    if (window.valid_to <= window.valid_from) {
      ctx.addIssue({
        code: 'custom',
        message: 'valid_to must be after valid_from — the window is half-open [from, to)',
        path: ['valid_to'],
      })
    }
    if ((window.billing_adjust_kind === null) !== (window.billing_adjust_value === null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'a billing override needs both its kind and its value, or neither',
        path: ['billing_adjust_value'],
      })
    }
    // Tested as a STRING: `adjustValue` is a decimal that never becomes a JS number
    // (INV-5), and "0", "0.0" and "0.0000" all mean the same nothing.
    if (window.adjust_kind === 'ratio' && /^0(\.0+)?$/.test(window.adjust_value)) {
      ctx.addIssue({
        code: 'custom',
        message: 'a ratio of zero is an enforced rest, which is a roster change, not an adjustment',
        path: ['adjust_value'],
      })
    }

    // AN `explicit_hours` VALUE MUST BE A WHOLE NUMBER OF SECONDS (PD-95).
    //
    // `adjustValue` allows four decimal places because the column is NUMERIC(10,4), and
    // four decimal places of an HOUR is 0.36 s — finer than the unit the whole schema
    // stores durations in. `Hours.fromDecimalHours` refuses such a value outright, on the
    // stated ground that «a fractional second is a unit error somewhere upstream»; the
    // projection's SQL, computing the same rule, was rounding it silently. Two
    // implementations of one rule that disagree, and the API accepted the input that
    // separated them: `explicit_hours = "6.5001"` parsed, stored, projected as 23,400 s,
    // and threw a RangeError the moment any TypeScript caller touched the same window.
    //
    // The refusal belongs at the edge, and it is enforced BY THE VERY FUNCTION whose
    // contract it protects — so the check cannot drift away from the behaviour it stands
    // for. A ratio needs no such rule: it is truncated toward zero by `Hours.scale()` and
    // by the SQL alike, which is a defined answer rather than a disagreement.
    for (const [kind, value, path] of [
      [window.adjust_kind, window.adjust_value, 'adjust_value'],
      [window.billing_adjust_kind, window.billing_adjust_value, 'billing_adjust_value'],
    ] as const) {
      if (kind !== 'explicit_hours' || value === null) continue
      try {
        Hours.fromDecimalHours(value)
      } catch {
        ctx.addIssue({
          code: 'custom',
          message:
            `explicit_hours must be a whole number of seconds: ${value} h is not ` +
            '(durations are integer seconds — CONVENTIONS §3)',
          path: [path],
        })
      }
    }
  })
export type CreateSpecialPeriodInput = z.infer<typeof createSpecialPeriodSchema>

export const updateSpecialPeriodSchema = createSpecialPeriodSchema
export type UpdateSpecialPeriodInput = z.infer<typeof updateSpecialPeriodSchema>

export type SpecialPeriodRow = {
  id: string
  legal_entity_id: string
  scope_kind: SpecialPeriodScopeKind
  scope_ref: string
  valid_from: string
  valid_to: string
  roster_pattern_id: string | null
  roster_pattern_code: string | null
  roster_pattern_name_ar?: string | null
  adjust_kind: AdjustKind
  adjust_value: string
  billing_adjust_kind: AdjustKind | null
  billing_adjust_value: string | null
  name_ar: string
  reason: string | null
  unconfirmed: boolean
  /** Which months this window touches — R-8's month strip, and the point of PD-9. */
  periods_touched: readonly string[]
  created_by: string | null
  created_at: string
  archived_at: string | null
}

/** The `409` body when two windows claim the same scope, pattern and days. */
export type SpecialPeriodOverlapDetails = {
  scope_kind: SpecialPeriodScopeKind
  scope_ref: string
  roster_pattern_id: string | null
  conflicting_window: { id: string; name_ar: string; valid_from: string; valid_to: string }
}
