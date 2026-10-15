import { z } from 'zod'

/** Phase-0 §316/326: POST accepts intent; job progress and the report are separate reads. */
export const dryRunStartInputSchema = z.strictObject({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})
export const dryRunStartResponseSchema = z.strictObject({
  job_id: z.string().min(1),
  status: z.literal('queued'),
})
export const dryRunJobStatusSchema = z.enum(['queued', 'running', 'complete', 'failed'])
export const dryRunJobResponseSchema = z.strictObject({
  job_id: z.string().min(1),
  status: dryRunJobStatusSchema,
  report_id: z.string().nullable(),
  error: z.record(z.string(), z.unknown()).nullable(),
})
export const dryRunProgressEventSchema = z.strictObject({
  type: z.literal('rules.dry_run.progress'),
  recipient_user_id: z.string(),
  job_id: z.string(),
  rule_set_id: z.string(),
  status: dryRunJobStatusSchema,
  report_id: z.string().optional(),
  error: z.record(z.string(), z.unknown()).optional(),
})

const dryRunReportRowSchema = z.object({
  subject: z.record(z.string(), z.unknown()),
  before: z.string(), after: z.string(), delta: z.string(),
  traceBeforeId: z.string().optional(), traceAfterId: z.string().optional(),
}).passthrough()

export const dryRunReportResponseSchema = z.strictObject({
  id: z.string(), rule_set_id: z.string(), version_hash: z.string(),
  period: z.string(), status: z.string(),
  rows: z.array(dryRunReportRowSchema),
  skipped: z.array(z.object({ kind: z.string(), reason: z.string() })),
  kind_outcomes: z.array(z.object({
    kind: z.string(), changed: z.boolean(), status: z.enum(['computed', 'not_previewable']),
    outcome: z.record(z.string(), z.unknown()).optional(), reason: z.string().optional(),
  })),
  truncated: z.boolean(),
  summary: z.record(z.string(), z.unknown()),
  total_row_count: z.number().int(),
  totals: z.record(z.string(), z.unknown()),
  trace_id: z.string(),
})

export type DryRunStartResponse = z.infer<typeof dryRunStartResponseSchema>
export type DryRunJobResponse = z.infer<typeof dryRunJobResponseSchema>
export type DryRunProgressEvent = z.infer<typeof dryRunProgressEventSchema>
