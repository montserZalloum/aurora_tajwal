import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * SS wage allocation across concurrent contracts (spec §2.9, §3) — v2 (PD-358).
 *
 * A person with more than one contract contributes through exactly one of them;
 * `strategy` says which. v1 shipped `highest_wage` only; phase 5 widens the enum to
 * the §3 set and changes the DEFAULT to `primary_contract` (spec §3: «primary_contract
 * → fallback earliest_active_contract»). `fallback` names the contract to use when
 * the chosen strategy resolves to none.
 *
 * v1 keys keep their name, type and default: a v1 rule wrote `strategy:
 * 'highest_wage'`, which is still a legal value and still its own stored value.
 */
export const ssAllocationParameters = z.strictObject({
  enabled: templateEnabled,
  strategy: z
    .enum(['highest_wage', 'primary_contract', 'highest_pot_contract', 'earliest_active_contract'])
    .default('primary_contract'),
  fallback: z.enum(['earliest_active_contract']).default('earliest_active_contract'),
})
export type SsAllocationParameters = z.infer<typeof ssAllocationParameters>
