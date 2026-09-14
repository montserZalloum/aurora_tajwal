import { z } from 'zod'
import { dateString } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { rosterCoverKind } from './source.js'

/**
 * What a `ClassificationSource.firstPass` is handed (phase-4 spec §2.2):
 *
 *   DayInput = { actualSeconds, roster, standardDaySeconds, entryDate, weekday,
 *                inAt?, outAt?, calendarFlags }
 *
 * Built from the phase-2/3 rows by the api module (`day-input.ts`, P4-T04) —
 * `transition_day_override` FIRST, then the dated `pattern_day` — so the pure
 * function itself never touches the database. CamelCase per the spec; the row
 * schemas in `api.ts` mirror the DDL in snake_case.
 *
 * UNITS ARE EXPLICIT: every duration is INTEGER SECONDS (CONVENTIONS §3). The two
 * NULLABLES carry meaning, and the roster cover mirrors the phase-2 constraint both
 * of its sources enforce (`pattern_day_rest_is_empty` / `transition_day_override_rest_is_empty`,
 * 0200):
 *
 *   - `roster` — a cover a pattern day lays on the date. Its `kind` is `work`, `rest`
 *                or `public_holiday`; `unassigned` is never a cover. A WORK or
 *                PUBLIC_HOLIDAY cover carries POSITIVE scheduled seconds — a PH day
 *                is a work day converted to PH and KEEPS those seconds (PD-66,
 *                PRD-INV-22, PD-349). A REST cover is a real cover of ZERO seconds.
 *                A date no pattern day covers is `roster: null` — never a cover, and
 *                never the rest zero.
 *   - `standardDaySeconds`  — BR-20's declared standard day; `null` means the
 *                             parameter is unset and an unassigned day is
 *                             rest-day work (spec §2.5).
 *
 * `inAt` / `outAt` are OPTIONAL, not nullable: they are absent on totals-only
 * sites (Cementra — spec §2.1), which is exactly what degrades the concurrency
 * check to `day_sum_only`. Punch times when they exist, `manual_in_at` /
 * `manual_out_at` (PD-12) for manual entry.
 */

/**
 * The roster cover for the contract-day: `transition_day_override` first (§5.2.3).
 * The phase-2 constraints both sources enforce (0200) are mirrored here so a builder
 * cannot hand the classifier a cover the database would refuse: a REST cover carries
 * ZERO seconds, a WORK or PUBLIC_HOLIDAY cover carries POSITIVE seconds, and a date no
 * pattern day covers is `roster: null` (PD-349). A PH cover is a converted work day and
 * is therefore positive — never the rest zero and never null.
 */
export const rosterCoverSchema = z
  .strictObject({
    kind: rosterCoverKind,
    seconds: z.int().nonnegative(),
  })
  .superRefine((cover, ctx) => {
    if (cover.kind === 'rest' && cover.seconds !== 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'a rest cover carries zero seconds (pattern_day_rest_is_empty, 0200)',
        path: ['seconds'],
      })
    }
    if (cover.kind !== 'rest' && cover.seconds === 0) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a work or public-holiday cover carries positive seconds — a PH day keeps the ' +
          'hours of the work day it converted (PRD-INV-22, PD-349)',
        path: ['seconds'],
      })
    }
  })
export type RosterCover = z.infer<typeof rosterCoverSchema>

/**
 * What the calendar says about the entry day, for THIS contract —
 * `client_holiday_recognition` already applied (FR-FRI-11). Phase 7's `calendar`
 * source extends this; `roster_comparison` reads only what is here.
 */
export const calendarFlagsSchema = z.strictObject({
  recognisedPublicHoliday: z.boolean().default(false),
})
export type CalendarFlags = z.infer<typeof calendarFlagsSchema>

export const dayInputSchema = z.strictObject({
  /** = `attendance_record.payable_seconds`, already rounded at station D (DD-16). */
  actualSeconds: z.int().nonnegative(),
  roster: rosterCoverSchema.nullable(),
  standardDaySeconds: z.int().nonnegative().nullable(),
  /** BR-5: the day the shift started, Asia/Amman. */
  entryDate: dateString,
  /** ISO weekday, 1 = Monday … 7 = Sunday — the rostering convention (`cycle.ts`). */
  weekday: z.int().min(1).max(7),
  inAt: instantString.optional(),
  outAt: instantString.optional(),
  calendarFlags: calendarFlagsSchema.default({ recognisedPublicHoliday: false }),
})
export type DayInput = z.infer<typeof dayInputSchema>
