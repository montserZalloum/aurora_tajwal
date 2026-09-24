import { z } from 'zod'
import { dateString, id, periodString, reasonText } from '../common.js'
import { pageQuerySchema } from '../pagination.js'

/**
 * Assignment segments (FR-ROS-3c, PRD-INV-3, phase-2 spec §1.3 and §2.2).
 *
 * An employee's month is the SUM OF HIS SEGMENTS. Not a field on a row keyed
 * `(employee, month)` — that model cannot represent a mid-month flip for one employee at
 * all, and representing exactly that is the whole of goal G4.
 *
 * A segment is OPEN-ENDED unless closed: «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting
 * §3.1). `valid_to: null` is unbounded above, so one open segment blocks every later start
 * until it is closed — which is the point, and which is why `PUT /assignments` with a date
 * INSIDE an existing segment SPLITS it rather than failing: R-5's drag is one call, one
 * transaction, two segments out, one `audit_event` each.
 *
 * A segment is also per DEPARTMENT. The same person in two departments has two contracts,
 * two segments, two rosters and two independent computations (third meeting §3.1, BR-23),
 * and a segment filed against a department its contract does not belong to is a roster
 * nobody will look for in the right place — so the database refuses it outright.
 */

export const putAssignmentSchema = z
  .object({
    employment_contract_id: id,
    department_id: id.nullable().default(null),
    roster_pattern_id: id,
    valid_from: dateString,
    /** null = open-ended, and that is the DEFAULT. Closing is a separate, deliberate act. */
    valid_to: dateString.nullable().default(null),
    reason: reasonText.nullable().default(null),
  })
  .superRefine((segment, ctx) => {
    if (segment.valid_to !== null && segment.valid_to <= segment.valid_from) {
      ctx.addIssue({
        code: 'custom',
        message: 'valid_to must be after valid_from — the range is half-open [from, to)',
        path: ['valid_to'],
      })
    }
  })
export type PutAssignmentInput = z.infer<typeof putAssignmentSchema>

export const closeAssignmentSchema = z.object({
  /** Exclusive: the segment's last covered day is the day before this one. */
  valid_to: dateString,
  reason: reasonText.nullable().default(null),
})
export type CloseAssignmentInput = z.infer<typeof closeAssignmentSchema>

export const listAssignmentsQuerySchema = z.strictObject({
  contract: id.optional(),
  person: id.optional(),
  department: id.optional(),
  period: periodString.optional(),
  /** A pattern CODE, not an id: a monthly slice is a new row every month under the same code. */
  pattern_code: z.string().trim().min(1).max(64).optional(),
  /** The employee: PREFIX on the job number, CONTAINS on the name — `GET /persons`' own `q`. */
  q: z.string().trim().min(1).max(200).optional(),
  ...pageQuerySchema.shape,
})
export type ListAssignmentsQuery = z.infer<typeof listAssignmentsQuerySchema>

export type AssignmentRow = {
  id: string
  legal_entity_id: string
  person_id: string
  employment_contract_id: string
  department_id: string | null
  roster_pattern_id: string
  pattern_code: string
  pattern_name_ar?: string
  /**
   * `GET /assignments` only — joined in so R-5 names every row itself. Resolving them from
   * one capped `GET /persons` page left anyone past the cap nameless and siteless.
   */
  person_name_ar?: string
  master_job_number?: string | null
  /** The contract's own site — the one a segment is rostered at, not the person's first. */
  site_id?: string | null
  site_name_ar?: string | null
  valid_from: string
  valid_to: string | null
  reason: string | null
  flip_event_id: string | null
  created_by: string | null
  created_at: string
}

/**
 * What `PUT /assignments` returns. A split answers with BOTH segments — the one that was
 * shortened and the one that opened — because R-5 has to redraw the timeline and a caller
 * that only heard about the new one would leave the old bar at its old length.
 */
export type PutAssignmentResult = {
  segments: readonly AssignmentRow[]
  /** `split` when a date inside an existing segment cut it in two; `opened` otherwise. */
  outcome: 'opened' | 'split'
}

/**
 * The `409 AssignmentOverlap` body. `PRD-INV-3` is enforced by an EXCLUDE constraint, and
 * the API's job is to turn a `23P01` into an answer that NAMES the segment in the way —
 * "nothing moved, and here is what is standing there" — because R-5 shows it inline beside
 * the bar the user just dragged.
 */
export type AssignmentOverlapDetails = {
  employment_contract_id: string
  conflicting_segment: {
    id: string
    roster_pattern_id: string
    pattern_code: string
    pattern_name_ar?: string | null
    person_name_ar?: string | null
    department_name_ar?: string | null
    valid_from: string
    valid_from_label?: string | null
    valid_to: string | null
  }
}
