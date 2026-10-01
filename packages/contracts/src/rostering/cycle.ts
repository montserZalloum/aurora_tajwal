import { z } from 'zod'
import { code, dateString, id, nameAr, nameEn } from '../common.js'
import { pageQuerySchema } from '../pagination.js'

export const listCyclesQuerySchema = z.strictObject({
  site: id.optional(),
  /** The cycles this department may use: its own and its site's site-wide ones (PD-503). */
  department: id.optional(),
  ...pageQuerySchema.shape,
})
export type ListCyclesQuery = z.infer<typeof listCyclesQuerySchema>

/**
 * Cycle definitions and the generator (FR-ROS-3a, phase-2 spec §1.1 and §2.1).
 *
 * A cycle is a LENGTH, an ANCHOR DATE and an ordered sequence of `(shift, days)` segments
 * that sums to the length. Phosphate's fixed crews are `[morning 7, rest 7]` on fourteen
 * days; its flipping crews are `[morning 7, rest 7, evening 7, rest 7]` on twenty-eight.
 * A and B are THE SAME CYCLE read at different `crew_offset`s — A1 at 0 and B1 at 7; A3 at
 * 0, B4 at 7, A4 at 14 and B3 at 21 — which is what makes «مرآة» literally true of the two
 * crews rather than a description of two hand-authored tables.
 *
 * Two fields carry decisions recorded in DECISIONS.md rather than inherited from spec §1.1:
 *
 *   `anchor_date` (PD-58) is the cycle's PHASE. `boundary_day` can say which weekday blocks
 *   turn over on; it cannot say which Sunday crew A's block starts, and with a fortnightly
 *   cycle that is a coin flip. Phosphate anchors at 2026-01-04 — and the first three days of
 *   the corpus range, 1–3 January, are the tail of a block that began 2025-12-28, which the
 *   generator produces correctly only because the phase is anchored outside the range asked for.
 *
 *   There is NO `flipping` boolean (PD-60). Flipping is the sequence naming two work shifts.
 *   A flag beside the sequence would be a second place for one fact to be wrong, and an
 *   under-determined one: it cannot say which shift a shift flips to. R-2's flipping toggle
 *   stays as an editor affordance that writes the doubled sequence.
 */

/** FR-ROS-6b. What happens on the day a roster turns over; all three write an override row. */
export const TRANSITION_DAY_RULES = ['double_shift', 'enforced_rest', 'split_at_handover'] as const
export type TransitionDayRule = (typeof TRANSITION_DAY_RULES)[number]
export const TRANSITION_DAY_RULE_LABEL_AR = {
  double_shift: 'شفت مزدوج',
  enforced_rest: 'راحة مفروضة',
  split_at_handover: 'تقسيم عند التسليم',
} as const satisfies Record<TransitionDayRule, string>

/**
 * One stretch of a cycle. `shift_type_id: null` is rest — expressed as an explicit null
 * rather than by omitting the segment, because a cycle whose days do not add up to its
 * length is a cycle with a hole in it, and the sum is what the database CHECKs.
 */
export const cycleSegmentSchema = z.object({
  shift_type_id: id.nullable(),
  days: z.int().min(1).max(366),
})
export type CycleSegment = z.infer<typeof cycleSegmentSchema>

export const createCycleSchema = z
  .object({
    scope_site_id: id,
    /**
     * Q-28. The cycle's scope is a CHOICE the caller states, never a default: a department
     * of `scope_site_id`, or `null` for «كل أقسام الموقع» (site-wide). Every pattern and
     * slice generated from the cycle inherits it (`generator/yearly-plan.ts`), and R-5/R-9
     * offer a site-wide pattern to every department of its site (`patternFitsDepartment`).
     * The key is required so a form with no scope field cannot silently mean site-wide.
     */
    scope_department_id: id.nullable(),
    code,
    name_ar: nameAr,
    name_en: nameEn,
    cycle_length_days: z.int().min(1).max(366),
    /**
     * PD-59. The ISO weekday (1 = Monday … 7 = Sunday) every block boundary falls on,
     * or null when the cycle makes no such claim — a 4-on/4-off does not. Declaring it is
     * what turns «every six-hour day is a Sunday», all 58 of them, from an observation about
     * the data into a property of the schema.
     */
    boundary_day: z.int().min(1).max(7).nullable().default(null),
    anchor_date: dateString,
    shift_sequence: z.array(cycleSegmentSchema).min(1),
    transition_day_rule: z.enum(TRANSITION_DAY_RULES).default('split_at_handover'),
  })
  .superRefine((cycle, ctx) => {
    const declared = cycle.shift_sequence.reduce((sum, segment) => sum + segment.days, 0)
    if (declared !== cycle.cycle_length_days) {
      ctx.addIssue({
        code: 'custom',
        message: `the sequence covers ${declared} days but the cycle is ${cycle.cycle_length_days}`,
        path: ['shift_sequence'],
      })
    }
    if (cycle.boundary_day === null) return
    if (cycle.cycle_length_days % 7 !== 0) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a cycle that claims a boundary weekday must be a whole number of weeks long, ' +
          'or its boundaries walk around the week',
        path: ['boundary_day'],
      })
      return
    }
    let offset = 0
    for (const [index, segment] of cycle.shift_sequence.entries()) {
      if (offset % 7 !== 0) {
        ctx.addIssue({
          code: 'custom',
          message:
            `segment ${index + 1} starts ${offset} days after the anchor, which is not a whole ` +
            'number of weeks — its boundary would fall on a different weekday',
          path: ['shift_sequence', index],
        })
        return
      }
      offset += segment.days
    }
  })
export type CreateCycleInput = z.infer<typeof createCycleSchema>

export const updateCycleSchema = createCycleSchema
export type UpdateCycleInput = z.infer<typeof updateCycleSchema>

/** `POST /cycles/{id}/generate`. Idempotent per (cycle, range, generator_version, crew_offset). */
export const generateSchema = z
  .object({
    from: dateString,
    to: dateString,
    period_kind: z.enum(['yearly_plan', 'monthly_slice', 'date_range']),
    /**
     * One generated pattern per offset. Phosphate's eight patterns are three cycles at
     * eight offsets: A1/B1 from the fixed-morning cycle at 0 and 7, A2/B2 from the
     * fixed-evening cycle at 0 and 7, and A3/B4/A4/B3 from the flipping cycle at 0, 7,
     * 14 and 21.
     */
    crew_offsets: z.array(z.int().min(0).max(365)).min(1).default([0]),
    /** The code each generated pattern takes, one per offset and in the same order. */
    pattern_codes: z.array(code).min(1),
  })
  .superRefine((request, ctx) => {
    if (request.to < request.from) {
      ctx.addIssue({ code: 'custom', message: 'to must not precede from', path: ['to'] })
    }
    if (request.pattern_codes.length !== request.crew_offsets.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'one pattern code per crew offset, in the same order',
        path: ['pattern_codes'],
      })
    }
  })
export type GenerateInput = z.infer<typeof generateSchema>

/**
 * What `generate` answers with BEFORE anything is committed to a screen — CONVENTIONS §4's
 * "no bulk change without a preview". R-2's dialog shows the per-month المطلوب this
 * generation produces and does not close until somebody has looked at it, because a
 * generated year is 403 rows nobody will read afterwards.
 */
export type GenerateSummary = {
  cycle_id: string
  generator_version: number
  patterns: readonly {
    roster_pattern_id: string
    code: string
    crew_offset: number
    /**
     * `create` = a new snapshot; `regenerate` = the existing one with the same code, period
     * type and start date was updated in place (PD-628).
     */
    mode: 'create' | 'regenerate'
    /** Per month of the generated range, in ascending order. */
    months: readonly { period: string; required_seconds: number; roster_seconds: number }[]
    work_days: number
    rest_days: number
    /** Days generated as a half-shift at the handover — the 58 boundary Sundays. */
    boundary_split_days: number
    total_seconds: number
  }[]
  /** True when re-running produced no change at all: the idempotence R-2 relies on. */
  unchanged: boolean
}

export type CycleRow = {
  id: string
  legal_entity_id: string
  scope_site_id: string
  scope_department_id: string | null
  code: string
  name_ar: string
  name_en: string | null
  cycle_length_days: number
  boundary_day: number | null
  anchor_date: string
  shift_sequence: readonly CycleSegment[]
  transition_day_rule: TransitionDayRule
  retired_at: string | null
  created_by: string | null
  created_at: string
  /** Live generated snapshots of this cycle (R-2's «مولَّدة / غير مولَّدة»); the roster cache is not one. */
  generated_pattern_count: number
  /** ISO instant the generator last created or changed one of them; null when never generated. */
  last_generated_at: string | null
}

/** `GET /cycles/{id}/generated-patterns` — one live generated snapshot of the cycle. */
export type GeneratedCyclePattern = {
  roster_pattern_id: string
  code: string
  crew_offset: number
  period_kind: 'yearly_plan' | 'monthly_slice' | 'date_range'
  period_start: string
  period_end: string
  /** ISO instants. */
  created_at: string
  last_generated_at: string | null
}
