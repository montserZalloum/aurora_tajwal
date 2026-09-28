import { z } from 'zod'
import { id, periodString } from '../common.js'
import type { DayKind } from './pattern.js'
import type { AdjustKind } from './special-period.js'

/**
 * The two projections, read-only by construction (PRD-INV-2, PRD-INV-22; spec §1.5, §2.4).
 *
 * THERE IS NO WRITE SCHEMA IN THIS FILE, AND THAT IS THE POINT. `/required-hours`,
 * `/roster-hours` and `/transition-days` are GET-only: no `create*`, no `update*`, and no
 * service method anywhere takes one of these values as an argument. The previous vendor's
 * engagement ended on the opposite decision — المطلوب was stored while one Phosphate
 * pattern ranges 168 to 204 across a year — and a stored number the roster can move
 * underneath is a number that is wrong for as long as nobody looks.
 *
 * `required` and `roster` are DIFFERENT QUANTITIES with distinct branded types
 * (`rostering/hours.ts`). They cross the wire as `{ seconds }` under DIFFERENT KEYS, and
 * the endpoint that returns one never returns it under the other's name.
 */

export const requiredHoursQuerySchema = z.object({
  person: id.optional(),
  contract: id.optional(),
  department: id.optional(),
  /** The contract's own `site_id` — R-7's «الموقع» filter. */
  site: id.optional(),
  /** Every contract whose site belongs to this client — R-7's «العميل» filter. */
  client: id.optional(),
  period: periodString,
  face: z.enum(['payroll', 'billing']).default('payroll'),
})
export type RequiredHoursQuery = z.infer<typeof requiredHoursQuerySchema>

export const rosterHoursQuerySchema = z.object({
  person: id.optional(),
  contract: id.optional(),
  department: id.optional(),
  /** The contract's own `site_id` — R-7's «الموقع» filter. */
  site: id.optional(),
  /** Every contract whose site belongs to this client — R-7's «العميل» filter. */
  client: id.optional(),
  period: periodString,
})
export type RosterHoursQuery = z.infer<typeof rosterHoursQuerySchema>

/**
 * Where the walk found a day, in precedence order (0745 `rostering_day_overrides`):
 * `coverage_exception` = an APPROVED temporary coverage exception day, `override` = the
 * flip's `transition_day_override`, `segment` = the covering assignment's pattern day,
 * `none` = nothing covered the date — a real answer, not a zero.
 */
export const ROSTER_DAY_SOURCES = ['coverage_exception', 'override', 'segment', 'none'] as const
export type RosterDaySource = (typeof ROSTER_DAY_SOURCES)[number]

/**
 * One entry per employed date — the trace R-7 renders through `<WhyThisNumber>`.
 *
 * `source` is the load-bearing field — see `ROSTER_DAY_SOURCES` above.
 */
export type BreakdownEntry = {
  date: string
  source: RosterDaySource
  pattern_code: string | null
  pattern_name_ar?: string | null
  day_kind: DayKind | null
  /** What the day contributed to المطلوب — 0 on a public holiday, by design. */
  required_seconds: number
  /** What the day contributed to `roster_hours` — the pattern's own hours, PH included. */
  roster_seconds: number
  special_period: {
    id: string
    name_ar: string
    adjust_kind: AdjustKind
    adjust_value: string
    face: 'payroll' | 'billing'
  } | null
  boundary_split: boolean
}

export type RequiredHoursResponse = {
  employment_contract_id: string
  person_id: string
  /** The person's name and job number, so a screen never looks them up in a capped list. */
  person_name_ar?: string
  master_job_number?: string | null
  period: string
  face: 'payroll' | 'billing'
  /** المطلوب. Public holidays excluded; the PH-adjacent absence reduction applied. */
  required: { seconds: number }
  employed_days: number
  /** FR-ROS-4 / case E10. Zero until phase 3 has absences; `source` says which. */
  absence_reduction: { seconds: number }
  absence_source: string
  breakdown: readonly BreakdownEntry[]
  computed_at: string
  inputs_hash: string
  trace_id?: string
}

export type RosterHoursResponse = {
  employment_contract_id: string
  person_id: string
  /** The person's name and job number, so a screen never looks them up in a capped list. */
  person_name_ar?: string
  master_job_number?: string | null
  period: string
  /** PH-INCLUSIVE, no absence concession. BR-6a reads this and nothing else does. */
  roster: { seconds: number }
  employed_days: number
  breakdown: readonly BreakdownEntry[]
  computed_at: string
  inputs_hash: string
  trace_id?: string
}
