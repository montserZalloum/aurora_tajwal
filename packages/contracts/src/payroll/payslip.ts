import { z } from 'zod'
import { id, moneyString, periodString } from '../common.js'
import { TRACE_STEP_KINDS } from '../rules/trace.js'
import type { ResolutionTraceStep } from '../rules/trace.js'
import { instantString } from '../attendance/enums.js'
import { payrollRunStatus, payrollVersionKind, payslipStatus } from './enums.js'
import { payslipLineRowSchema, payslipRowSchema } from './rows.js'

/**
 * `GET /payslips/{id}`, `GET /payslips/{id}/trace` and
 * `GET /persons/{id}/payslip?period=` (spec §4, §1.2, §2.14).
 *
 * The line wire adds `quantity_twin`: hour-class lines carry integer seconds and the
 * decimal-hours string beside them (INV-5's hours twin, the classification convention),
 * every other line carries its decimal `quantity`. `trace_id` on every money-producing
 * line is the link to the full `WhyThisNumber` trace (CONVENTIONS §4).
 */

/**
 * Non-negative decimal hours, the twin of an integer-seconds quantity (INV-5). Named
 * `payslipDecimalHoursString` and not `nonNegativeDecimalHoursString` because the
 * classification module already exports one from the same root barrel.
 */
export const payslipDecimalHoursString = z
  .string()
  .regex(/^\d+(\.\d+)?$/, 'a non-negative decimal-hours string, e.g. "12.5"')

/**
 * The quantity twin: `{seconds, hours}` for an hour-class line, `{quantity}` for every
 * other. Two shapes rather than one nullable pair, so a client cannot read a missing
 * seconds value as zero.
 */
export const payslipQuantityTwinSchema = z.union([
  z.strictObject({
    seconds: z.int().nonnegative(),
    hours: payslipDecimalHoursString,
  }),
  z.strictObject({ quantity: moneyString }),
])
export type PayslipQuantityTwin = z.infer<typeof payslipQuantityTwinSchema>

/** A `payslip_line` row plus the display twin (spec §1.2 PLAN). */
export const payslipLineWireSchema = payslipLineRowSchema.extend({
  quantity_twin: payslipQuantityTwinSchema.nullable(),
})
export type PayslipLineWire = z.infer<typeof payslipLineWireSchema>

/** `GET /payslips/{id}` — the slip and its ordered lines. */
export const payslipResponseSchema = z.strictObject({
  payslip: payslipRowSchema,
  lines: z.array(payslipLineWireSchema),
})
export type PayslipResponse = z.infer<typeof payslipResponseSchema>

/**
 * One step of the resolution trace. Mirrors `ResolutionTraceStep` (phase 0,
 * `rules/trace.ts`) — the DOMAIN type has no Zod schema because phase 0 only needed the
 * type; this is its wire shape, and the inferred type is assignable to it.
 */
export const resolutionTraceStepSchema: z.ZodType<ResolutionTraceStep> = z.strictObject({
  kind: z.enum(TRACE_STEP_KINDS),
  label: z.string().min(1),
  from: z.string().min(1),
  value: z.string().optional(),
  unit: z.string().optional(),
  expr: z.string().optional(),
  ruleId: id.optional(),
  ruleSetVersion: z.int().optional(),
  templateCode: z.string().optional(),
  templateVersion: z.int().optional(),
})

/** `GET /payslips/{id}/trace` — per line, the ordered steps that produced its amount. */
export const payslipTraceResponseSchema = z.strictObject({
  payslip_id: id,
  lines: z.array(
    z.strictObject({
      line_id: id,
      trace_id: id.nullable(),
      steps: z.array(resolutionTraceStepSchema),
    }),
  ),
})
export type PayslipTraceResponse = z.infer<typeof payslipTraceResponseSchema>

/**
 * `GET /persons/{id}/payslip?period=[&run_id=]` — the ASSEMBLED السلب (spec §2.14, FR-PAY-7).
 * E2E-010: without `run_id` it is the CURRENT run's; `run_id` names one earlier version.
 */
export const assembledPayslipQuerySchema = z.strictObject({ period: periodString, run_id: id.optional() })
export type AssembledPayslipQuery = z.infer<typeof assembledPayslipQuerySchema>

/** One half of a free-date cycle: its own month's slip (spec §2.14). */
export const assembledPayslipHalfSchema = z.strictObject({
  period_ref: periodString,
  payslip_id: id,
})
export type AssembledPayslipHalf = z.infer<typeof assembledPayslipHalfSchema>

/**
 * E2E-010 — one run version holding this person's slips for the month (audit → post_audit →
 * payment, re-runs by sequence), newest first. `net` is the person's net in THAT version;
 * `is_current` marks the version the default read assembles.
 */
export const assembledPayslipVersionSchema = z.strictObject({
  run_id: id,
  version_kind: payrollVersionKind,
  sequence: z.int().min(1),
  run_status: payrollRunStatus,
  allowance_stale_at: instantString.nullable(),
  started_at: instantString,
  net: moneyString,
  halted: z.boolean(),
  is_current: z.boolean(),
})
export type AssembledPayslipVersion = z.infer<typeof assembledPayslipVersionSchema>

export const assembledPayslipResponseSchema = z.strictObject({
  person_id: id,
  person_name_ar: z.string().nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  period: periodString,
  slips: z.array(payslipRowSchema),
  primary_payslip_id: id.nullable(),
  person_level_lines: z.array(payslipLineWireSchema),
  halves: z.array(assembledPayslipHalfSchema),
  summed_net: moneyString,
  status: payslipStatus,
  /** The run these slips belong to; null when the person has no slip this month. Staff read only. */
  run_id: id.nullable().optional(),
  /** Every version, newest first (E2E-010). Staff read only — the employee portal omits it. */
  versions: z.array(assembledPayslipVersionSchema).optional(),
})
export type AssembledPayslipResponse = z.infer<typeof assembledPayslipResponseSchema>
