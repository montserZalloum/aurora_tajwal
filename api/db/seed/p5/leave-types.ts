import { appPool } from '../../../src/platform/db/pool.js'
import { leaveTypeId } from './keys.js'

/**
 * `leave_type`, `leave_tier` and `leave_accrual_window` for the default legal entity
 * (phase-5 spec §1.4, §2.7, §6.1; FR-PAY-15, FR-FRI-12, DD-15).
 *
 * The four types the phase ships: annual, sick (the three conditional statutory tiers),
 * bereavement (a direct grant) and unpaid. The Arabic names are the customer's own
 * (`packages/seed-data/src/core.ts` `LEAVE_TYPES`); the old code strings remain only as
 * seed-local ID keys, because the corpus carries no code for them.
 *
 * `counts_toward_rest_week` is per type (FR-FRI-12): annual/sick/bereavement ✓, unpaid ✗.
 * Sick's tiers 2 and 3 are CONDITIONAL, not day ranges — `condition_kind` is `hospitalised`
 * and `medical_committee` — which is why the table is (from_day, to_day, pct, condition)
 * and the contiguity assertion runs per condition_kind (v1.1, spec §1.4).
 *
 * The window is `per_contract_year` on every type — the shipped DD-15 default, and the
 * completeness check requires a window for every type ("window set for every type",
 * spec §3). The task's row-by-row list named it explicitly only for annual and sick; it is
 * written for all four rather than left absent, which would be a completeness gap.
 *
 * Idempotent: every row has a deterministic id and `ON CONFLICT DO NOTHING`.
 */

type SeedLeaveType = {
  /** Seed-local ID key; never written to or read from the leave_type table. */
  code: string
  kind: 'annual' | 'sick' | 'bereavement' | 'unpaid'
  nameAr: string
  annualEntitlementDays: string
  accrualRule: 'monthly_pro_rata' | 'annual_grant' | 'none'
  carriesOver: boolean
  expiresWithContractYear: boolean
  balanceCapDays: string | null
  requiresDocument: boolean
  directGrant: boolean
  countsTowardRestWeek: boolean
  tiers: ReadonlyArray<{
    sequence: number
    fromDay: number
    toDay: number | null
    payPercentage: string
    conditionKind: string
    conditionEvidenceRequired: boolean
  }>
}

const LEAVE_TYPES: readonly SeedLeaveType[] = [
  {
    code: 'ANNUAL',
    kind: 'annual',
    nameAr: 'إجازة سنوية',
    annualEntitlementDays: '14.00',
    accrualRule: 'monthly_pro_rata',
    carriesOver: true,
    expiresWithContractYear: false,
    balanceCapDays: null,
    requiresDocument: false,
    directGrant: false,
    countsTowardRestWeek: true,
    tiers: [
      {
        sequence: 1,
        fromDay: 1,
        toDay: 365,
        payPercentage: '100.00',
        conditionKind: 'none',
        conditionEvidenceRequired: false,
      },
    ],
  },
  {
    code: 'SICK',
    kind: 'sick',
    nameAr: 'إجازة مرضية',
    annualEntitlementDays: '14.00',
    accrualRule: 'annual_grant',
    carriesOver: false,
    expiresWithContractYear: true,
    balanceCapDays: null,
    requiresDocument: true,
    directGrant: false,
    countsTowardRestWeek: true,
    // spec §2.7: (1, 1–14, 100 %, none); (2, 15–28, 100 %, hospitalised, evidence);
    // (3, 15–28, 50 %, medical_committee, evidence). Conditional, contiguous per kind.
    tiers: [
      {
        sequence: 1,
        fromDay: 1,
        toDay: 14,
        payPercentage: '100.00',
        conditionKind: 'none',
        conditionEvidenceRequired: false,
      },
      {
        sequence: 2,
        fromDay: 15,
        toDay: 28,
        payPercentage: '100.00',
        conditionKind: 'hospitalised',
        conditionEvidenceRequired: true,
      },
      {
        sequence: 3,
        fromDay: 15,
        toDay: 28,
        payPercentage: '50.00',
        conditionKind: 'medical_committee',
        conditionEvidenceRequired: true,
      },
    ],
  },
  {
    code: 'BEREAVEMENT',
    kind: 'bereavement',
    nameAr: 'إجازة وفاة (عزاء)',
    annualEntitlementDays: '3.00',
    accrualRule: 'none',
    carriesOver: false,
    expiresWithContractYear: false,
    balanceCapDays: null,
    requiresDocument: true,
    directGrant: true,
    countsTowardRestWeek: true,
    tiers: [
      {
        sequence: 1,
        fromDay: 1,
        toDay: 3,
        payPercentage: '100.00',
        conditionKind: 'none',
        conditionEvidenceRequired: false,
      },
    ],
  },
  {
    code: 'UNPAID',
    kind: 'unpaid',
    nameAr: 'إجازة بدون راتب',
    annualEntitlementDays: '0.00',
    accrualRule: 'none',
    carriesOver: false,
    expiresWithContractYear: false,
    balanceCapDays: null,
    requiresDocument: false,
    directGrant: false,
    countsTowardRestWeek: false,
    tiers: [
      {
        sequence: 1,
        fromDay: 1,
        toDay: 365,
        payPercentage: '0.00',
        conditionKind: 'none',
        conditionEvidenceRequired: false,
      },
    ],
  },
]

export async function loadLeaveTypes(): Promise<void> {
  const pool = appPool()
  for (const type of LEAVE_TYPES) {
    const id = leaveTypeId(type.code)
    await pool.query(
      `INSERT INTO leave_type
         (id, legal_entity_id, kind, name_ar, annual_entitlement_days, accrual_rule,
          carries_over, expires_with_contract_year, balance_cap_days, requires_document,
          direct_grant, counts_toward_rest_week)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4::numeric, $5, $6, $7, $8::numeric,
               $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        type.kind,
        type.nameAr,
        type.annualEntitlementDays,
        type.accrualRule,
        type.carriesOver,
        type.expiresWithContractYear,
        type.balanceCapDays,
        type.requiresDocument,
        type.directGrant,
        type.countsTowardRestWeek,
      ],
    )

    for (const tier of type.tiers) {
      await pool.query(
        `INSERT INTO leave_tier
           (leave_type_id, legal_entity_id, sequence, from_day, to_day, pay_percentage,
            condition_kind, condition_evidence_required)
         VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::numeric, $6, $7)
         ON CONFLICT (leave_type_id, sequence) WHERE archived_at IS NULL DO NOTHING`,
        [
          id,
          tier.sequence,
          tier.fromDay,
          tier.toDay,
          tier.payPercentage,
          tier.conditionKind,
          tier.conditionEvidenceRequired,
        ],
      )
    }

    await pool.query(
      `INSERT INTO leave_accrual_window (leave_type_id, legal_entity_id, window_kind)
       VALUES ($1, default_legal_entity_id(), 'per_contract_year')
       ON CONFLICT (leave_type_id) DO NOTHING`,
      [id],
    )
  }
}
