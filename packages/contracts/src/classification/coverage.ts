import { z } from 'zod'
import { dateString, id, periodString } from '../common.js'

/**
 * The shared classification coverage wire model (phase-4 §2.9, PD-542).
 * `in_flight` reports covering work: any running request takes precedence over any
 * pending request, then a failure from the latest row per scope × month (excluding
 * `merged_into_pending`). Known request errors cross the wire as short operator-facing
 * Arabic. `last_run_at` is the newest finished run that wrote these records. Counts are
 * record counts; instants are canonical ISO-8601 strings from `Date.toISOString()`.
 */

export const classificationCoverageStatusSchema = z.enum([
  'complete',
  'partial',
  'none',
  'stale',
  'empty',
])
export type ClassificationCoverageStatus = z.infer<typeof classificationCoverageStatusSchema>

export const classificationCoverageSchema = z.strictObject({
  status: classificationCoverageStatusSchema,
  records: z.int().nonnegative(),
  classified: z.int().nonnegative(),
  missing: z.int().nonnegative(),
  stale: z.int().nonnegative(),
  halted: z.int().nonnegative(),
  /** Classified client-final records preserved despite governing rule/classifier version drift. */
  client_final_preserved: z.int().nonnegative().optional(),
  in_flight: z.enum(['pending', 'running', 'failed']).nullable(),
  in_flight_error: z.string().nullable(),
  last_run_at: z.string().datetime().nullable(),
  /** Server-side operational state for the attendance classification callout. */
  refresh_state: z.enum(['current', 'refreshing', 'attention', 'frozen']).optional(),
  /** Plain Arabic recovery reason, supplied by the coverage reader. */
  refresh_reason: z.string().nullable().optional(),
  /** Machine-readable recovery path; only retryable failures expose a manual retry. */
  refresh_reason_code: z.enum([
    'retry_budget_exhausted',
    'request_failed',
    'halted',
    'no_active_rule_set',
  ]).nullable().optional(),
  /**
   * E2E-012: true when EVERY contract in scope sits in a closed accounting period for the
   * month, so the runner would skip them all (`locked_skipped`) and a re-classify request
   * would do nothing. T-1/T-4's reader sets it; absent means the reader did not say.
   */
  period_closed: z.boolean().optional(),
  /** True when every requested department-month is proposed or closed. */
  period_frozen: z.boolean().optional(),
})
export type ClassificationCoverage = z.infer<typeof classificationCoverageSchema>

export const classificationCoverageContractSchema = classificationCoverageSchema.extend({
  employment_contract_id: id,
})
export type ClassificationCoverageContract = z.infer<typeof classificationCoverageContractSchema>

/** A missing or stale attendance record, with latest-run halt evidence when available. */
export const classificationCoverageGapSchema = z.strictObject({
  attendance_record_id: id,
  employment_contract_id: id,
  entry_date: dateString,
  gap: z.enum(['missing', 'stale']),
  halt: z.record(z.string(), z.unknown()).nullable(),
})
export type ClassificationCoverageGap = z.infer<typeof classificationCoverageGapSchema>

export const classificationCoverageQuerySchema = z
  .strictObject({
    department: id.optional(),
    contract: id.optional(),
    period: periodString,
  })
  .superRefine((query, ctx) => {
    if ((query.department === undefined) === (query.contract === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'exactly one of department or contract is required',
      })
    }
  })
export type ClassificationCoverageQuery = z.infer<typeof classificationCoverageQuerySchema>

export const classificationCoverageResponseSchema = z.strictObject({
  coverage: classificationCoverageSchema,
  contracts: z.array(classificationCoverageContractSchema),
  gaps: z.array(classificationCoverageGapSchema),
})
export type ClassificationCoverageResponse = z.infer<typeof classificationCoverageResponseSchema>

/** One pure status rule, shared by aggregate and per-contract readers. */
export function deriveClassificationCoverageStatus(
  counts: Pick<ClassificationCoverage, 'records' | 'classified' | 'missing' | 'stale'>,
): ClassificationCoverageStatus {
  if (counts.records === 0) return 'empty'
  if (counts.missing === 0 && counts.stale === 0) return 'complete'
  if (counts.classified === 0) return 'none'
  if (counts.missing > 0) return 'partial'
  return 'stale'
}
