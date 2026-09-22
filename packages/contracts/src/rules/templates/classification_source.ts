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
 * PHASE 7 pins the shapes phase 4 reserved (spec §2.4). Every field stays FLAT — a
 * rule's parameters are merged over the template's defaults as flat JSON (phase-0
 * spec §2.2), which a discriminated union per source would not survive. The
 * `checkout_threshold` block is `checkout_bands`, `night_bands`, `regular_hours`,
 * `weekday_as_holiday`, `partial_hour_unit` and `time_parsing`; the `calendar`
 * block is `calendar_base`, `weekday_as_holiday` and `date_overrides`. Both blocks
 * default to empty/neutral values and mean nothing while `source =
 * 'roster_comparison'`.
 *
 * `partial_hour_unit` and `time_parsing` are NOT read by the pure `firstPass` (it
 * never rounds, DD-16): they parameterise the signed-daily-sheet parser and the
 * completeness check — the parser quantises the parsed hh:mm durations (6:30 → 6.5,
 * never 6.3) and the check asserts `time_parsing = 'hh:mm'` for any contract
 * resolving this source (§2.4).
 *
 * Every decimal is a non-negative STRING (INV-5), the same idiom as
 * `standard_day_hours`. `weekday_as_holiday` members are ISO weekdays (1 = Monday …
 * 7 = Sunday, the rostering convention); `date_overrides` entries are concrete
 * yyyy-MM-dd dates overriding the weekday rule for their day.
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
  checkout_bands: z
    .array(
      z.strictObject({
        at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'an "HH:MM" clock time'),
        ot_hours: z
          .string()
          .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string, e.g. "2.0000"'),
      }),
    )
    .default([]),
  night_bands: z
    .array(
      z.strictObject({
        from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'an "HH:MM" clock time'),
        to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'an "HH:MM" clock time'),
        ot_hours: z
          .string()
          .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string, e.g. "2.0000"'),
      }),
    )
    .default([]),
  regular_hours: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string, e.g. "8.0000"')
    .nullable()
    .default(null),
  calendar_base: z.enum(['roster_comparison', 'flat']).default('roster_comparison'),
  date_overrides: z
    .array(
      z.strictObject({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as yyyy-MM-dd'),
        hour_class: z.enum(['overtime_holiday', 'overtime', 'regular']),
      }),
    )
    .default([]),
  partial_hour_unit: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string, e.g. "0.1000"')
    .default('0.1'),
  time_parsing: z.literal('hh:mm').default('hh:mm'),
  weekday_as_holiday: z.array(z.int().min(1).max(7)).default([]),
})
export type ClassificationSourceParameters = z.infer<typeof classificationSourceParameters>
