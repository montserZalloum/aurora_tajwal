import { z } from 'zod'
import { code, dateString, id, nameAr, nameEn, periodString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { patternListTotalsSchema } from '../list-totals.js'

/**
 * Roster patterns and their days (BR-14, FR-ROS-9, phase-2 spec §1.2 and §2.7).
 *
 * **A pattern code is not a key.** BR-14 makes identity `(code, site/department, period)`,
 * and the corpus is unambiguous about what it costs to get that wrong:
 *
 *   `M`  = 200 h at GAS and 168 h at Cementra and Maint, in the SAME May 2026
 *   `K`  = 8 h × 31 = 248 at JPMC and 12 h × 27 = 324 at Golden
 *   `KK` = 31 days / 248 h in May and 26 days / 208 h in July, at the same Cementra
 *          department with substantially the same crew
 *
 * That last one is why `period` is MANDATORY on the list query rather than merely
 * available: a screen that lists patterns without a period is a screen that will show one
 * of the two `KK`s and call it the pattern. The API answers `422 PatternScopeRequired`.
 *
 * A generated pattern's days are READ-ONLY (`409 GeneratedPattern`). Editing a day of a
 * generated year is how a plan comes to disagree with the cycle that produced it, and the
 * fix — regenerate, or author a pattern of your own — is always available.
 */

export const PERIOD_KINDS = ['monthly_slice', 'date_range', 'yearly_plan'] as const
export type PeriodKind = (typeof PERIOD_KINDS)[number]

/**
 * Every `roster_pattern.period_kind` a READ can return. `cycle` (migration 0735) is the
 * one continuous pattern per (cycle, crew offset) that every assignment to a generated
 * pattern is stored against: its `pattern_day` rows are a cache of the cycle, filled on
 * demand for each assignment's whole validity window, so a finite snapshot can never end
 * an employee's roster. It is never posted — nobody creates or generates one by hand —
 * which is why it is not in `PERIOD_KINDS`.
 */
export const STORED_PERIOD_KINDS = [...PERIOD_KINDS, 'cycle'] as const
export type StoredPeriodKind = (typeof STORED_PERIOD_KINDS)[number]

export const DAY_KINDS = ['work', 'rest', 'public_holiday'] as const
export type DayKind = (typeof DAY_KINDS)[number]

/** Which half of a boundary day this is: the crew arriving, the crew leaving, or one crew doing both. */
export const BOUNDARY_ROLES = ['incoming', 'outgoing', 'both'] as const
export type BoundaryRole = (typeof BOUNDARY_ROLES)[number]
export const BOUNDARY_ROLE_LABEL_AR = {
  incoming: 'القادم',
  outgoing: 'المغادر',
  both: 'كلاهما',
} as const satisfies Record<BoundaryRole, string>

export const createPatternSchema = z
  .object({
    scope_site_id: id,
    /**
     * PD-503 (Q-28): a department of `scope_site_id`, or `null` for site-wide — stated,
     * never defaulted, the same rule `createCycleSchema` keeps.
     */
    scope_department_id: id.nullable(),
    code,
    name_ar: nameAr,
    name_en: nameEn,
    period_kind: z.enum(PERIOD_KINDS),
    period_start: dateString,
    period_end: dateString,
    /**
     * A PERSONAL pattern (case B4). Phosphate July's `KK` is «ناجح» — 22 days × 12 h =
     * 264 h — and `F` is «طاعي», 228 h with six-hour days on the 5th and the 19th. Both
     * are named after the man who works them, and both are assignable only to him.
     */
    person_id: id.nullable().default(null),
  })
  .superRefine((pattern, ctx) => {
    if (pattern.period_end < pattern.period_start) {
      ctx.addIssue({
        code: 'custom',
        message: 'period_end must not precede period_start',
        path: ['period_end'],
      })
    }
  })
export type CreatePatternInput = z.infer<typeof createPatternSchema>

export const updatePatternSchema = createPatternSchema
export type UpdatePatternInput = z.infer<typeof updatePatternSchema>

/** BR-14 in the query string: `period` is required, and a bare code is refused. */
export const listPatternsQuerySchema = z.strictObject({
  site: id.optional(),
  /** The patterns this department may use: its own and its site's site-wide ones (PD-503). */
  department: id.optional(),
  period: periodString,
  /**
   * Widens `period` to a RANGE of months, `period`…`period_to` inclusive, or `open` for every
   * month from `period` on: the patterns an open-ended assignment may be filed against are
   * those covering ANY part of it (G-09), not only its first month. `period` stays mandatory
   * (BR-14) — this only moves the window's far edge.
   */
  period_to: z.union([periodString, z.literal('open')]).optional(),
  person: id.optional(),
  include_retired: z.preprocess(
    (value) => (value === undefined ? undefined : value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value),
    z.boolean().default(false),
  ),
  ...pageQuerySchema.shape,
})
export type ListPatternsQuery = z.infer<typeof listPatternsQuerySchema>

export const listPatternDuplicatesQuerySchema = z.strictObject({
  site: id.optional(),
  period: periodString,
  ...pageQuerySchema.shape,
})
export type ListPatternDuplicatesQuery = z.infer<typeof listPatternDuplicatesQuerySchema>

/** `PUT /patterns/{id}/days` — authored patterns only. */
export const putPatternDaysSchema = z.object({
  days: z
    .array(
      z.object({
        date: dateString,
        day_kind: z.enum(DAY_KINDS),
        seconds: z.int().min(0).max(86_400),
        shift_type_id: id.nullable().default(null),
      }),
    )
    .min(1)
    .max(500),
})
export type PutPatternDaysInput = z.infer<typeof putPatternDaysSchema>

/** `POST /patterns/{id}/slices` — monthly slices cut from a yearly plan. */
export const sliceSchema = z.object({
  months: z.array(periodString).min(1).max(24),
})
export type SliceInput = z.infer<typeof sliceSchema>

export type PatternDayRow = {
  roster_pattern_id: string
  date: string
  day_kind: DayKind
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: BoundaryRole | null
}

export type PatternRow = {
  id: string
  legal_entity_id: string
  scope_site_id: string
  scope_department_id: string | null
  code: string
  name_ar: string
  name_en: string | null
  period_kind: StoredPeriodKind
  period_start: string
  period_end: string
  generated_from_cycle_id: string | null
  generator_version: number | null
  crew_offset: number | null
  sliced_from_pattern_id: string | null
  /** GENERATED in the database from `generated_from_cycle_id IS NULL`; never posted. */
  authored: boolean
  person_id: string | null
  dedup_of_pattern_id: string | null
  /** Σ of the pattern's own days inside the queried period — the number BR-14 is about. */
  period_seconds: number
  work_days: number
  rest_days: number
  boundary_split_days: number
  retired_at: string | null
  created_by: string | null
  created_at: string
}

/** Wire responses for R-3 authoring: parse server facts before rendering totals or days. */
export const patternRowSchema: z.ZodType<PatternRow> = z.object({
  id, legal_entity_id: id, scope_site_id: id, scope_department_id: id.nullable(),
  code, name_ar: nameAr, name_en: z.string().nullable(), period_kind: z.enum(STORED_PERIOD_KINDS),
  period_start: dateString, period_end: dateString, generated_from_cycle_id: id.nullable(),
  generator_version: z.number().int().nullable(), crew_offset: z.number().int().nullable(),
  sliced_from_pattern_id: id.nullable(), authored: z.boolean(), person_id: id.nullable(),
  dedup_of_pattern_id: id.nullable(), period_seconds: z.number().int(), work_days: z.number().int(),
  rest_days: z.number().int(), boundary_split_days: z.number().int(), retired_at: z.string().nullable(),
  created_by: z.string().nullable(), created_at: z.string(),
})
export const patternDayRowSchema: z.ZodType<PatternDayRow> = z.object({
  roster_pattern_id: id, date: dateString, day_kind: z.enum(DAY_KINDS), seconds: z.number().int(),
  shift_type_id: id.nullable(), boundary_split: z.boolean(), boundary_role: z.enum(BOUNDARY_ROLES).nullable(),
})
export const patternListResponseSchema = z.object({
  rows: z.array(patternRowSchema), total_row_count: z.number().int(), totals: patternListTotalsSchema,
})
export const patternDaysResponseSchema = z.object({
  rows: z.array(patternDayRowSchema), total_row_count: z.number().int(), totals: z.record(z.string(), z.unknown()),
})

/**
 * Q-28. Whether a pattern of the site on screen may serve `departmentId`: one scoped to that
 * department, or a site-wide one (`scope_department_id` null — chosen explicitly on R-2).
 * The caller has already narrowed to the site (BR-14: a pattern's identity includes it).
 * One rule for R-5's segment picker and R-9's declaration mapping.
 */
export function patternFitsDepartment(
  pattern: Pick<PatternRow, 'scope_department_id'>,
  departmentId: string | null | undefined,
): boolean {
  return pattern.scope_department_id === null || pattern.scope_department_id === departmentId
}

/**
 * FR-ROS-9. Two patterns in the same scope and period whose days are identical cell for
 * cell — `M ≡ MHD4`, `MHD1 ≡ MHD12`. R-3 lists them with a *mark as duplicate of* action;
 * NOTHING IS MERGED and no assignment is rewritten, because a duplicate is a note for a
 * human and a merge is a decision about who works what.
 */
export type DuplicateCandidate = {
  roster_pattern_id: string
  code: string
  pattern_name_ar?: string
  duplicate_of_pattern_id: string
  duplicate_of_code: string
  duplicate_of_pattern_name_ar?: string
  period_start: string
  day_count: number
  /** Assignments that would be affected IF anybody merged. Shown so nobody does it blind. */
  assignment_count: number
}

export const markDuplicateSchema = z.object({
  reason: z.string().min(3).max(1000).nullable().default(null),
})
export type MarkDuplicateInput = z.infer<typeof markDuplicateSchema>
