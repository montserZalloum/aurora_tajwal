import { z } from 'zod'
import { dateString, id, periodString } from '../common.js'

/**
 * The shared classification coverage wire model (phase-4 §2.9, PD-CLASSCOV).
 * `in_flight` stays null until the classification request model is available.
 * Durations/counts are record counts, and instants are canonical ISO-8601 strings.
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
  in_flight: z.enum(['pending', 'running', 'failed']).nullable(),
  in_flight_error: z.string().nullable(),
  last_run_at: z.string().datetime().nullable(),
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
