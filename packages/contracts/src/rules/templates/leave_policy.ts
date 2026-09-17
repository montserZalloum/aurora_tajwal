import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Leave policy (spec §2.7, §3; DD-15) — v2 (PD-358).
 *
 * v1 shipped `accrual_window` (`per_contract_year`) and the `annual_tiers` statutory
 * ladder. Phase 5 adds:
 *
 *  - `sick_tiers`, the statutory sick schedule of §2.7 as three CONDITIONAL tiers:
 *    days 1–14 at 100 % with no condition; days 15–28 at 100 % IF hospitalised;
 *    days 15–28 at 50 % BY medical committee. `pay_percentage` is a decimal STRING
 *    (INV-5): no percentage ever crosses the wire as a JS number.
 *  - `sick_carries_over` (false — sick lapses with the contract year) and
 *    `cap_at_balance` (true — cap at balance for ALL types, F2's asymmetry is not
 *    reproduced).
 *  - `counts_toward_rest_week_by_type` (FR-FRI-12): annual ✓ sick ✓ bereavement ✓
 *    unpaid ✗, keyed by leave-type code.
 *
 * v1 keys keep their name, type and default — a v1 rule's stored annual tiers parse
 * under this schema.
 */
export const leavePolicyParameters = z.strictObject({
  enabled: templateEnabled,
  accrual_window: z
    .enum(['per_contract_year', 'per_request', 'lifetime'])
    .default('per_contract_year'),
  annual_tiers: z
    .array(
      z.strictObject({
        from_year: z.int(),
        to_year: z.int().nullable(),
        days: z.int(),
      }),
    )
    .default([
      { from_year: 1, to_year: 5, days: 14 },
      { from_year: 6, to_year: null, days: 21 },
    ]),
  /**
   * §2.7's statutory sick schedule, conditional rather than a day range: tiers 2 and
   * 3 share days 15–28 and differ by `condition_kind` and `pay_percentage`.
   */
  sick_tiers: z
    .array(
      z.strictObject({
        sequence: z.int(),
        from_day: z.int(),
        to_day: z.int().nullable(),
        /** A decimal percentage string (INV-5), e.g. "100.00". */
        pay_percentage: templateMoney,
        condition_kind: z.string().min(1),
        evidence_required: z.boolean(),
      }),
    )
    .default([
      {
        sequence: 1,
        from_day: 1,
        to_day: 14,
        pay_percentage: '100.00',
        condition_kind: 'none',
        evidence_required: false,
      },
      {
        sequence: 2,
        from_day: 15,
        to_day: 28,
        pay_percentage: '100.00',
        condition_kind: 'hospitalised',
        evidence_required: true,
      },
      {
        sequence: 3,
        from_day: 15,
        to_day: 28,
        pay_percentage: '50.00',
        condition_kind: 'medical_committee',
        evidence_required: true,
      },
    ]),
  /** §2.7: annual carries over, sick lapses with the contract year. */
  sick_carries_over: z.boolean().default(false),
  /** §2.7: cap at balance for all types symmetrically (F2's asymmetry not reproduced). */
  cap_at_balance: z.boolean().default(true),
  /** FR-FRI-12 defaults per leave-type code; consumed by rest_proration §2.5. */
  counts_toward_rest_week_by_type: z
    .record(z.string(), z.boolean())
    .default({ annual: true, sick: true, bereavement: true, unpaid: false }),
})
export type LeavePolicyParameters = z.infer<typeof leavePolicyParameters>
