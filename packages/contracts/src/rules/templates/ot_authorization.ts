import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * The overtime-authorisation gate (third meeting §5.1, spec §3): when `required`,
 * overtime only pays against an approved authorisation. The gate's effective date
 * (`ot_authorization_gate_from`) is a legal-entity configuration (PD-13), not a
 * rule parameter.
 */
export const otAuthorizationParameters = z.strictObject({
  enabled: templateEnabled,
  required: z.boolean().default(true),
  document_required: z.boolean().default(false),
})
export type OtAuthorizationParameters = z.infer<typeof otAuthorizationParameters>
