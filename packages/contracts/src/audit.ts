import { z } from 'zod'
import { pageQuerySchema } from './pagination.js'

/** Query keys accepted by the audit and override list endpoints. */
export const auditListQuerySchema = z.strictObject({
  entity_type: z.string().min(1).optional(),
  entity_id: z.string().min(1).optional(),
  actor_id: z.string().min(1).optional(),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type AuditListQuery = z.infer<typeof auditListQuerySchema>

export const overrideAuditListQuerySchema = z.strictObject({
  subject: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type OverrideAuditListQuery = z.infer<typeof overrideAuditListQuerySchema>

export const reasonCodeListQuerySchema = z.strictObject({
  domain: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type ReasonCodeListQuery = z.infer<typeof reasonCodeListQuerySchema>
