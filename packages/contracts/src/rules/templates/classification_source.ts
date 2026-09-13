import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Where classification takes its truth from (PD-11): `roster_comparison` in the
 * phases that compare punches to the roster; `checkout_threshold` and `calendar`
 * arrive with their evaluators in phase 7.
 *
 * `standard_day_hours` is BR-20 (phase-4 spec §2.5): the declared standard day a
 * cohort whose pay ignores the roster (the shutdown's flat cycle) falls back on
 * when no `pattern_day` covers a contract-day. NULL is the default and means «no
 * fallback» — an unassigned day is then rest-day work, and the completeness check
 * WARNS for a مقطوع cohort without it (phase-4 spec §3). The Shutdown profile sets
 * 12. Phase 5's `flat_cycle` pay model reads the same value through the rules
 * engine; the parameter lives on THIS kind so classification never imports a
 * pay-model semantic (the dependency law, phase-4 spec §8). Hours as a decimal
 * STRING, like `ot_authorization.threshold_hours_per_period` (INV-5).
 *
 * `checkout_bands` and `weekday_as_holiday` are RESERVED for phase 7's two
 * sources (phase-4 spec §3): present in the schema now so the phase-7 evaluators
 * add rows and semantics, not columns. Both default to empty and mean nothing
 * while `source = 'roster_comparison'`. The fields stay FLAT — a rule's
 * parameters are merged over the template's defaults as flat JSON (phase-0 spec
 * §2.2), which a discriminated union per source would not survive.
 * `weekday_as_holiday` members are ISO weekdays (1 = Monday … 7 = Sunday, the
 * rostering convention); `checkout_bands`' element shape is phase 7's to pin.
 */
export const classificationSourceParameters = z.strictObject({
  enabled: templateEnabled,
  source: z
    .enum(['roster_comparison', 'checkout_threshold', 'calendar'])
    .default('roster_comparison'),
  standard_day_hours: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string, e.g. "12.0000"')
    .nullable()
    .default(null),
  checkout_bands: z.array(z.unknown()).default([]),
  weekday_as_holiday: z.array(z.int().min(1).max(7)).default([]),
})
export type ClassificationSourceParameters = z.infer<typeof classificationSourceParameters>
