import { z } from 'zod'
import { dateString, id, moneyString, periodString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { instantString } from '../attendance/enums.js'
import { payCycleEndMode, payCycleKind, payCycleStatus, participationRouting } from './enums.js'
import { payCycleParticipationRowSchema, payCycleRowSchema } from './rows.js'

/**
 * `/pay-cycles` (spec §4, §1.1, §2.14; FR-PAY-16, P-9).
 *
 * A cycle is declared with a start, an editable-or-open end, its population, its pay
 * model and its own one settlement. A `free_date` cycle's half for a month closes with
 * that calendar month (BR-19); attendance outside the declared window raises
 * `cycle_window_breach` rather than being absorbed silently.
 */

/** `POST /pay-cycles`. */
export const createPayCycleSchema = z
  .strictObject({
    kind: payCycleKind,
    period_start: dateString,
    period_end: dateString.nullable().default(null),
    end_mode: payCycleEndMode,
    pay_model_rule_id: id.nullable().default(null),
    advance_batch_id: id.nullable().default(null),
    declared_standard_day_hours: z.int().positive().nullable().default(null),
    work_package_ids: z.array(id).default([]),
  })
  .superRefine((body, ctx) => {
    if (body.end_mode === 'planned_editable' && body.period_end === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'a planned_editable cycle names its end date',
        path: ['period_end'],
      })
    }
    if (body.period_end !== null && body.period_end < body.period_start) {
      ctx.addIssue({ code: 'custom', message: 'period_end must not precede period_start' })
    }
  })
export type CreatePayCycleInput = z.infer<typeof createPayCycleSchema>

/** `PUT /pay-cycles/{id}` — the mutable fields; `kind` is fixed at creation. */
export const updatePayCycleSchema = z.strictObject({
  period_start: dateString.optional(),
  period_end: dateString.nullable().optional(),
  end_mode: payCycleEndMode.optional(),
  pay_model_rule_id: id.nullable().optional(),
  advance_batch_id: id.nullable().optional(),
  declared_standard_day_hours: z.int().positive().nullable().optional(),
  work_package_ids: z.array(id).optional(),
})
export type UpdatePayCycleInput = z.infer<typeof updatePayCycleSchema>

/** `POST /pay-cycles/{id}/participants` — routing, personal rate and its memo (§1.1). */
export const addPayCycleParticipantSchema = z.strictObject({
  employment_contract_id: id,
  person_id: id,
  work_package_id: id.nullable().default(null),
  routing: participationRouting.default('direct'),
  personal_daily_rate: moneyString.nullable().default(null),
  rate_source_document_key: z.string().nullable().default(null),
})
export type AddPayCycleParticipantInput = z.infer<typeof addPayCycleParticipantSchema>

/**
 * `GET /pay-cycles?status=&from=&to=` (PD-421) — the entity's cycles in the one list
 * envelope (PD-94). `status` is the closed vocabulary; `from`/`to` are the date window a
 * cycle overlaps (`period_start <= to AND period_end >= from`). The route is the read
 * spec §4 never named (the P5-FIX-01 class).
 */
export const payCyclesQuerySchema = z.strictObject({
  status: payCycleStatus.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type PayCyclesQuery = z.infer<typeof payCyclesQuerySchema>

export const payCyclesResponseSchema = z.strictObject({
  rows: z.array(payCycleRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type PayCyclesResponse = z.infer<typeof payCyclesResponseSchema>

/** P-9's optional advance-window picker, restricted to windows overlapping its cycle dates. */
export const payCycleAdvanceWindowsQuerySchema = z.strictObject({
  period_start: dateString,
  period_end: dateString.nullable().optional(),
}).superRefine((query, ctx) => {
  if (query.period_end !== undefined && query.period_end !== null && query.period_end < query.period_start) {
    ctx.addIssue({ code: 'custom', message: 'period_end must not precede period_start', path: ['period_end'] })
  }
})
export type PayCycleAdvanceWindowsQuery = z.infer<typeof payCycleAdvanceWindowsQuerySchema>

export const payCycleAdvanceWindowSchema = z.strictObject({
  id,
  scope_ref: z.string(),
  opens_at: instantString,
  closes_at: instantString,
})
export type PayCycleAdvanceWindow = z.infer<typeof payCycleAdvanceWindowSchema>

export const payCycleAdvanceWindowsResponseSchema = z.strictObject({
  rows: z.array(payCycleAdvanceWindowSchema),
})
export type PayCycleAdvanceWindowsResponse = z.infer<typeof payCycleAdvanceWindowsResponseSchema>

export const payCycleResponseSchema = z.strictObject({ cycle: payCycleRowSchema })
export type PayCycleResponse = z.infer<typeof payCycleResponseSchema>

export const payCycleParticipantsResponseSchema = z.strictObject({
  rows: z.array(payCycleParticipationRowSchema),
  total_row_count: z.int().nonnegative(),
})
export type PayCycleParticipantsResponse = z.infer<typeof payCycleParticipantsResponseSchema>

/** One monthly half of a free-date cycle (spec §2.14). */
export const payCycleHalfSchema = z.strictObject({
  year_month: periodString,
  accounting_period_id: id.nullable(),
  payslip_ids: z.array(id),
  payslip_summaries: z
    .array(
      z.strictObject({
        id,
        period_ref: periodString,
        person_name_ar: z.string().nullable().optional(),
        master_job_number: z.string().nullable().optional(),
      }),
    )
    .optional(),
})
export type PayCycleHalf = z.infer<typeof payCycleHalfSchema>

/** `GET /pay-cycles/{id}/halves`. */
export const payCycleHalvesResponseSchema = z.strictObject({
  pay_cycle_id: id,
  rows: z.array(payCycleHalfSchema),
  total_row_count: z.int().nonnegative(),
})
export type PayCycleHalvesResponse = z.infer<typeof payCycleHalvesResponseSchema>

/** `POST /pay-cycles/{id}/close-by-decision` — only for `open_closed_by_decision`. */
export const closePayCycleByDecisionSchema = z.strictObject({
  closed_at: instantString,
  note: z.string().max(1000).nullable().default(null),
})
export type ClosePayCycleByDecisionInput = z.infer<typeof closePayCycleByDecisionSchema>
