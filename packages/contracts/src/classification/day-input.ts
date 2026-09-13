import { z } from 'zod'
import { dateString } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { rosterDayKind } from './source.js'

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
 * NULLABLES carry meaning, per 0400's comments:
 *
 *   - `roster: null`        — no work-day covers the date (rest, PH, unassigned).
 *                             Distinct from a cover of zero seconds, which no
 *                             pattern day may carry.
 *   - `standardDaySeconds`  — BR-20's declared standard day; `null` means the
 *                             parameter is unset and an unassigned day is
 *                             rest-day work (spec §2.5).
 *
 * `inAt` / `outAt` are OPTIONAL, not nullable: they are absent on totals-only
 * sites (Cementra — spec §2.1), which is exactly what degrades the concurrency
 * check to `day_sum_only`. Punch times when they exist, `manual_in_at` /
 * `manual_out_at` (PD-12) for manual entry.
 */

/** The roster cover for the contract-day: `transition_day_override` first (§5.2.3). */
export const rosterCoverSchema = z.strictObject({
  kind: rosterDayKind,
  seconds: z.int().nonnegative(),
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
