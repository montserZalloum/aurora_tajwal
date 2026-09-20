import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

export const EOS_WAGE_BASES = ['last_basic_wage'] as const
export type EosWageBase = (typeof EOS_WAGE_BASES)[number]
export const EOS_WAGE_BASE_LABEL_AR = {
  last_basic_wage: 'آخر أجر أساسي',
} as const satisfies Record<EosWageBase, string>

/**
 * End-of-service indemnity (spec §2.11, §3; DD-6 `unconfirmed`) — v2 (PD-358).
 *
 * v1 shipped `months_per_year`, `wage_base` and `accrue_after_ssc_enrolment`. Phase 5
 * adds the two numbers §2.11's formula names: `year_basis` (service days ÷ 365.25) and
 * `enrolled_service_share` (the share of post-enrolment service that accrues; shipped
 * 0 for enrolled service).
 *
 * v1 keys keep their name, type and default; a v1 rule's stored parameters parse
 * unchanged.
 */
export const eosParameters = z.strictObject({
  enabled: templateEnabled,
  months_per_year: z.int().default(1),
  wage_base: z.enum(EOS_WAGE_BASES).default('last_basic_wage'),
  accrue_after_ssc_enrolment: z.boolean().default(false),
  /** §2.11: service years = service days ÷ this basis (365.25). */
  year_basis: templateMoney.default('365.2500'),
  /** §2.11/DD-6: the share of enrolled service that accrues; shipped 0 (`unconfirmed`). */
  enrolled_service_share: templateMoney.default('0.0000'),
})
export type EosParameters = z.infer<typeof eosParameters>
