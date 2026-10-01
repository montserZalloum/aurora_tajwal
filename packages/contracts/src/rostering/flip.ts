import { z } from 'zod'
import { dateString, id, periodString, reasonText, timeString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { TRANSITION_DAY_RULES, type TransitionDayRule } from './cycle.js'
import { DAY_KINDS, type DayKind } from './pattern.js'

const transitionDayPreviewSchema = z.object({
  employment_contract_id: id,
  person_id: id,
  date: dateString,
  rule_applied: z.enum(TRANSITION_DAY_RULES),
  day_kind: z.enum(DAY_KINDS),
  outgoing_seconds: z.number().int().nonnegative(),
  incoming_seconds: z.number().int().nonnegative(),
  seconds: z.number().int().nonnegative(),
  outgoing_pattern_id: id.nullable(),
  outgoing_pattern_code: z.string().nullable(),
  outgoing_pattern_name_ar: z.string().nullable().optional(),
  incoming_pattern_id: id,
  incoming_pattern_code: z.string(),
  incoming_pattern_name_ar: z.string().optional(),
  over_16h: z.boolean(),
}).strict()

const flipHoursDeltaSchema = z.object({
  employment_contract_id: id,
  period: periodString,
  required_seconds_before: z.number().int().nonnegative(),
  required_seconds_after: z.number().int().nonnegative(),
  roster_seconds_before: z.number().int().nonnegative(),
  roster_seconds_after: z.number().int().nonnegative(),
}).strict()

const flipPayImpactSchema = z.object({
  employment_contract_id: id,
  period: periodString,
  status: z.enum(['indicative', 'not_computed']),
  amount_before: z.string().nullable(),
  amount_after: z.string().nullable(),
  delta: z.string().nullable(),
  reason: z.string().nullable(),
}).strict()

/**
 * The flip (FR-ROS-6, 6a, 6b; phase-2 spec §1.3 and §2.3; goal G4).
 *
 * «قلب الروستر يجب أن يصبح حدثاً غير حدث» — the roster flip is meant to be a non-event.
 * It became one by being previewed before it is confirmed, and the preview is the answer
 * to the question the customer actually asked and the prototype did not answer (س6, third
 * meeting §5.6): «وين بوقفه ووين بخليه؟» — where does the cut fall?
 *
 * So the preview carries the CUT-OVER MOMENT (a date and a time), the transition day per
 * contract with its two halves spelled out, Δالمطلوب and Δ`roster_hours` per month, an
 * INDICATIVE pay delta, and the touched daily sheets with current approval instances. Confirm posts the
 * preview's id, and the event stores the report the actor saw — because in six months,
 * when somebody asks why that month was short, the answer has to be the picture that was
 * on the screen and not a recomputation of a world that has moved.
 *
 * Three refusals are part of the contract: `409 BackdatedFlip` (forward-only from the edit
 * day, Asia/Amman), `403 PermissionDenied` for an actor without the CONFIGURED flip role,
 * and `409 PreviewStale` when the inputs hash has moved — a holiday inserted between
 * preview and confirm changes المطلوب, and applying something other than what was
 * previewed is worse than failing.
 */

export const FLIP_SCOPE_KINDS = ['site', 'department', 'contract'] as const
export type FlipScopeKind = (typeof FLIP_SCOPE_KINDS)[number]
export const FLIP_SCOPE_KIND_LABEL_AR = {
  site: 'موقع',
  department: 'قسم',
  contract: 'عقد',
} as const satisfies Record<FlipScopeKind, string>

export const FLIP_REOPEN_SOURCES = ['NoApprovals', 'ApprovalStations'] as const
export type FlipReopenSource = (typeof FLIP_REOPEN_SOURCES)[number]
export const FLIP_REOPEN_SOURCE_LABEL_AR = {
  NoApprovals: 'لا توجد محطات اعتماد',
  ApprovalStations: 'محطات الاعتماد',
} as const satisfies Record<FlipReopenSource, string>

export const flipTouchedSheetSchema = z.object({
  employment_contract_id: id,
  date: dateString,
  /** Workflow station kind; the UI maps it to Arabic copy. */
  station: z.enum(['preparer', 'supervisor', 'client_rep', 'hr', 'payroll_intake', 'custom']),
  approval_state: z.enum(['completed', 'in_chain']),
}).strict()

/** R-6 preview response. */
export const flipPreviewReportSchema: z.ZodType<FlipPreviewReport> = z.object({
  preview_id: id,
  scope_kind: z.enum(FLIP_SCOPE_KINDS),
  scope_ref: id,
  scope_name_ar: z.string().nullable().optional(),
  effective_from: dateString,
  new_pattern_id: id,
  new_pattern_code: z.string(),
  new_pattern_name_ar: z.string().nullable().optional(),
  transition_day_rule_applied: z.enum(TRANSITION_DAY_RULES),
  cutover_moment: timeString.nullable(),
  affected_contract_ids: z.array(id),
  transition_days: z.array(transitionDayPreviewSchema),
  hours_deltas: z.array(flipHoursDeltaSchema),
  pay_impact: z.array(flipPayImpactSchema),
  reopen_days: z.array(flipTouchedSheetSchema),
  reopen_source: z.enum(FLIP_REOPEN_SOURCES),
  inputs_hash: z.string(),
  expires_at: z.string().datetime(),
  compensation_allowance_rule_id: id.nullable().optional(),
}).strict()

export const flipPreviewSchema = z.object({
  scope_kind: z.enum(FLIP_SCOPE_KINDS),
  scope_ref: id,
  effective_from: dateString,
  new_pattern_id: id,
  /** Omitted = the cycle's own `transition_day_rule`. The event records which was applied. */
  transition_day_rule: z.enum(TRANSITION_DAY_RULES).nullable().default(null),
  reason: reasonText,
  /** FR-PAY-14, off by default. Phase 5 grants it; phase 2 records that it was chosen. */
  compensation_allowance_rule_id: id.nullable().default(null),
})
export type FlipPreviewInput = z.infer<typeof flipPreviewSchema>

export const confirmFlipSchema = z.object({
  preview_id: id,
  /**
   * A PLAIN string here, not `reasonText`, and that is deliberate (PD-44, PD-72).
   *
   * `rostering.flip.confirm` is a sensitive permission, so a confirm with no reason must
   * come back as `422 ReasonRequired` — «a sensitive action attempted without a reason»,
   * which is the code `errors.ts` assigns to exactly this shape and which `createAuditWriter`
   * raises. `reasonText` is `z.string().min(3)`, so an empty reason would die in the
   * validation pipe as `ValidationFailed` instead, one layer too early and under the wrong
   * name — and PD-44 exists because that choice had to be made once rather than per endpoint.
   * The length floor still applies: the service checks it after the permission does.
   */
  reason: z.string().max(1000),
})
export type ConfirmFlipInput = z.infer<typeof confirmFlipSchema>

/** What the transition day becomes for one contract, under the rule that was resolved. */
export type TransitionDayPreview = {
  employment_contract_id: string
  person_id: string
  date: string
  rule_applied: TransitionDayRule
  day_kind: DayKind
  /** The 6 + 6. They sum to `seconds`, and the database CHECKs that they do. */
  outgoing_seconds: number
  incoming_seconds: number
  seconds: number
  outgoing_pattern_id: string | null
  outgoing_pattern_code: string | null
  outgoing_pattern_name_ar?: string | null
  incoming_pattern_id: string
  incoming_pattern_code: string
  incoming_pattern_name_ar?: string
  /**
   * FR-ATT-9: a `double_shift` day is eighteen hours and raises the >16 h alert in phase 3.
   * It does NOT block — the flip is a decision somebody with the authority made, and an
   * alert that blocks it is an alert that gets worked around.
   */
  over_16h: boolean
}

/** Per contract and month, what the flip does to the two quantities. Both exact today. */
export type FlipHoursDelta = {
  employment_contract_id: string
  period: string
  required_seconds_before: number
  required_seconds_after: number
  roster_seconds_before: number
  roster_seconds_after: number
}

/**
 * The money half, and it is labelled INDICATIVE on purpose («تقديري» on R-6).
 *
 * PRD §5.2.2 asks for "instant recalculation of pay impact" and means the exact number.
 * Phase 2 cannot produce it: the pay models arrive in phase 5, and phase 0 implements
 * exactly one template (`pay_model.monthly`). So the hours deltas above are exact NOW, and
 * this is the phase-0 `DryRunEvaluator`'s answer where a template exists. Where it does
 * not, `status` is `not_computed` — which is a structurally different answer from a delta
 * of zero, and conflating the two is how a screen tells somebody a flip is free.
 */
export type FlipPayImpact = {
  employment_contract_id: string
  period: string
  status: 'indicative' | 'not_computed'
  /** Decimal STRINGS (INV-5), null when `not_computed`. */
  amount_before: string | null
  amount_after: string | null
  delta: string | null
  reason: string | null
}

export type FlipPreviewReport = {
  preview_id: string
  scope_kind: FlipScopeKind
  scope_ref: string
  scope_name_ar?: string | null
  effective_from: string
  new_pattern_id: string
  new_pattern_code: string
  /** Nullable for events stored before the human-name projection was added. */
  new_pattern_name_ar?: string | null
  transition_day_rule_applied: TransitionDayRule
  /**
   * س6's answer, and the reason this field exists at all: the exact moment the roster
   * turns over. The incoming shift's handover for `split_at_handover`; midnight for
   * `enforced_rest` and `double_shift`, which have no handover to stand on.
   */
  cutover_moment: string | null
  affected_contract_ids: readonly string[]
  transition_days: readonly TransitionDayPreview[]
  hours_deltas: readonly FlipHoursDelta[]
  pay_impact: readonly FlipPayImpact[]
  /** Current approval instances on touched attendance sheets; content fingerprints decide invalidation. */
  reopen_days: readonly z.infer<typeof flipTouchedSheetSchema>[]
  reopen_source: FlipReopenSource
  /** What confirm compares against. A holiday inserted after this was taken invalidates it. */
  inputs_hash: string
  expires_at: string
}

export type FlipEventRow = {
  id: string
  legal_entity_id: string
  actor_id: string
  authorised_role: string
  /** Nullable for events written before the role-name projection existed. */
  authorised_role_name_ar?: string | null
  decided_at: string
  effective_from: string
  scope_kind: FlipScopeKind
  scope_ref: string
  scope_name_ar?: string | null
  new_pattern_id: string
  /** Nullable for events stored before the human-name projection was added. */
  new_pattern_name_ar?: string | null
  transition_day_rule_applied: TransitionDayRule
  reason: string
  cutover_moment: string | null
  preview_report: FlipPreviewReport
  affected_contract_ids: readonly string[]
  compensation_allowance_rule_id: string | null
  created_at: string
}

export const listFlipsQuerySchema = z.strictObject({
  scope_kind: z.enum(FLIP_SCOPE_KINDS).optional(),
  scope_ref: id.optional(),
  period: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type ListFlipsQuery = z.infer<typeof listFlipsQuerySchema>

/** R-11 renders these. Generated by the flip, read-only, and there is no endpoint that writes one. */
export type TransitionDayRow = {
  id: string
  employment_contract_id: string
  person_id: string
  date: string
  seconds: number
  day_kind: DayKind
  rule_applied: TransitionDayRule
  outgoing_pattern_id: string | null
  outgoing_pattern_code: string | null
  outgoing_pattern_name_ar?: string | null
  incoming_pattern_id: string
  incoming_pattern_code: string
  incoming_pattern_name_ar?: string
  outgoing_seconds: number
  incoming_seconds: number
  flip_event_id: string
  flip_scope_kind?: FlipScopeKind
  flip_scope_name_ar?: string | null
  flip_effective_from?: string
  person_name_ar?: string | null
  master_job_number?: string | null
  flip_pattern_name_ar?: string
  cutover_moment: string | null
  created_at: string
}

export const listTransitionDaysQuerySchema = z.strictObject({
  contract: id.optional(),
  department: id.optional(),
  period: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type ListTransitionDaysQuery = z.infer<typeof listTransitionDaysQuerySchema>

/** Re-exported so a caller wiring R-6 does not have to know the moment lives on the cycle. */
export const cutoverMomentSchema = timeString.nullable()
