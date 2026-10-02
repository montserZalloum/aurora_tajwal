import { z } from 'zod'
import { SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE } from '../../common.js'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Social-security enrolment policy (spec §2.9, §3; DD-7 inference R6) — v2 (PD-358).
 *
 * v1 shipped only `min_distinct_days`, the daily/hourly/piece threshold. Phase 5
 * makes the statutory rule expressible end to end:
 *
 *  - `mode`: `by_employment_type` (the statutory default) covers monthly/shifts/
 *    lump-sum always and daily/hourly/piece once the threshold is met;
 *    `distinct_days_only` applies the threshold to every type.
 *  - `day_threshold` / `first_month_threshold` / `threshold_operator`: G1's six
 *    variants (`>16 / ≥16 / >15 / ≥14 / >8 / ≥8`) are (threshold, operator) pairs.
 *  - `employee_rate` / `employer_rate`: the statutory 7.5 % / 14.25 % as exact
 *    decimal strings, imported from `common.ts` (P1-FIX-25) — never floats.
 *  - `pot_source`: whether the pot is `person.ss_registered_wage` (the default) or
 *    the full salary.
 *
 * `min_distinct_days` is the v1 key and is kept — now DOCUMENTED as the legacy alias
 * of `day_threshold`, and read by v1 rules only. A v1 rule's stored parameters parse
 * unchanged under this schema.
 */
export const ssPolicyParameters = z.strictObject({
  enabled: templateEnabled,
  /** v1 key; legacy alias of `day_threshold`, kept so a v1 rule still parses. */
  min_distinct_days: z.int().default(16),
  mode: z.enum(['by_employment_type', 'distinct_days_only']).default('by_employment_type'),
  day_threshold: z.int().default(16),
  first_month_threshold: z.int().default(16),
  threshold_operator: z.enum(['gte', 'gt']).default('gte'),
  employee_rate: templateMoney.default(SS_EMPLOYEE_RATE),
  employer_rate: templateMoney.default(SS_EMPLOYER_RATE),
  pot_source: z.enum(['registered_wage', 'full_salary']).default('registered_wage'),
  /**
   * PD-673 §12.3a — which ENTITLED, non-attended day states also count as SS days for an
   * ATTENDANCE-BASED contract, so abolishing typed zero records (§12.4b) cannot silently drop
   * days a worker is entitled to.
   *
   * The default is the EMPTY list, and that is deliberate: BR-9b counts `attendance_record`
   * days only, so an empty list changes no existing outcome. A site that wants paid leave or
   * recognised public holidays counted names them here. A fixed-pay EXEMPT contract is not
   * governed by this parameter — §12.3b counts its every employed day except unpaid leave
   * unconditionally, because its attendance is documentary rather than measured.
   */
  counted_entitled_states: z
    .array(z.enum(['paid_leave', 'public_holiday']))
    .default([]),
})
export type SsPolicyParameters = z.infer<typeof ssPolicyParameters>
