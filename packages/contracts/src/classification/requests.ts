import { z } from 'zod'

/**
 * PD-542 — the durable classification request queue's wire contract.
 * Import, badge replay and manual callers share the same scope/period row; the
 * attendance-owned producer does not import this module.
 */

export const CLASSIFICATION_REQUEST_SCOPE_KINDS = ['department', 'contract'] as const
export type ClassificationRequestScopeKind = (typeof CLASSIFICATION_REQUEST_SCOPE_KINDS)[number]
export const classificationRequestScopeKind = z.enum(CLASSIFICATION_REQUEST_SCOPE_KINDS)

export const CLASSIFICATION_REQUEST_STATUSES = ['pending', 'running', 'complete', 'failed'] as const
export type ClassificationRequestStatus = (typeof CLASSIFICATION_REQUEST_STATUSES)[number]
export const classificationRequestStatus = z.enum(CLASSIFICATION_REQUEST_STATUSES)

export const CLASSIFICATION_REQUEST_SOURCE_KINDS = [
  'import',
  'import_rerun',
  'badge_reprocess',
  'manual',
  'backfill',
  'sweep',
  'rule_activation',
] as const
export type ClassificationRequestSourceKind = (typeof CLASSIFICATION_REQUEST_SOURCE_KINDS)[number]
export const classificationRequestSourceKind = z.enum(CLASSIFICATION_REQUEST_SOURCE_KINDS)

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export const classificationRequestRowSchema = z
  .object({
    id: z.string().min(1),
    legal_entity_id: z.string().min(1),
    scope_kind: classificationRequestScopeKind,
    scope_ref: z.string().min(1),
    period: periodSchema,
    status: classificationRequestStatus,
    source_kind: classificationRequestSourceKind,
    source_kinds: z.array(classificationRequestSourceKind),
    source_ref: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
    not_before: z.string().nullable(),
    last_error_code: z.string().nullable(),
    last_error: z.string().nullable(),
    run_id: z.string().nullable(),
    requested_by: z.string().nullable(),
    requested_at: z.string(),
    started_at: z.string().nullable(),
    finished_at: z.string().nullable(),
  })
  .strict()
export type ClassificationRequestRow = z.infer<typeof classificationRequestRowSchema>

export const classificationRequestListResponseSchema = z
  .object({ rows: z.array(classificationRequestRowSchema) })
  .strict()
export type ClassificationRequestListResponse = z.infer<typeof classificationRequestListResponseSchema>

export const classificationRequestListQuerySchema = z
  .object({
    department: z.string().min(1).optional(),
    period: periodSchema.optional(),
    batch: z.string().min(1).optional(),
  })
  .strict()
  .refine((query) => !query.batch || (!query.department && !query.period), {
    message: 'batch cannot be combined with department or period',
  })
export type ClassificationRequestListQuery = z.infer<typeof classificationRequestListQuerySchema>

export const enqueueClassificationRequestQuerySchema = z
  .object({
    scope: classificationRequestScopeKind,
    ref: z.string().min(1),
    period: periodSchema,
  })
  .strict()
export type EnqueueClassificationRequestQuery = z.infer<typeof enqueueClassificationRequestQuerySchema>
