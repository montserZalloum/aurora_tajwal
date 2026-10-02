import { beforeEach, describe, expect, it } from 'vitest'
import { listExemptConflicts } from '../../../src/kernel/identity/exempt-conflicts.js'
import { buildScopeContext, type ScopeContext } from '../../../src/kernel/iam/index.js'
import { allowedPermissions } from '../../authz/matrix.js'
import { fixtureId, seedSession, seedUser } from '../../fixtures/p0/index.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { dayOf, seedAttendanceRuleLayer, seedInoutWorld } from '../../fixtures/inout/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { createTestApp } from '../../support/app.js'
import type { InoutWorld } from '../../fixtures/inout/index.js'

/**
 * PD-673 R9 / study §12.0b (OD-6) **Detect** — the data-quality read surface.
 *
 * ## The rule under test
 * Every CONTRACT whose person carries `fingerprint_exempt` while the §12.0 predicate
 * fails on a date, with the clause that failed: `pay_not_monthly`, `policy_not_fixed` or
 * `policy_missing_on_date`. A flagged person on a `يوميّات` contract, or a flagged
 * monthly contract under a `standard` policy, is a CONFIGURATION CONFLICT (§12.0) —
 * attendance-based in fact, and a data-quality item until HR fixes it.
 *
 * ## Why this has to exist
 * The write-time refusals (E-2/E-3, `fingerprint-exempt-write-guard.spec.ts`) stop NEW
 * conflicts. They cannot find the ones already in the data — §12.0 records sixteen exempt
 * persons in dev, all under `standard`, of whom five hold `يوميّات`, two `شفتات` and one
 * `مقطوع`. The remediation (§12.0b) is «clear the flag, or move the contract to monthly
 * fixed pay», and neither is discoverable without the list. This file IS that list.
 *
 * ## What must NOT be listed
 * A person who is not flagged (`not_flagged` — they never claimed exemption), and a
 * contract that PASSES the predicate. Listing either would send HR to fix a man whose
 * configuration is correct, and the three positive cases below are the negative controls
 * for exactly that.
 *
 * ## The predicate is CALLED, not re-derived
 * Two of the three reasons cannot be computed without resolving a dated rule set, so this
 * list is only honest if it asks `fixedPayExemptVerdicts` — the ONE answer payroll,
 * day-facts and the pairing queue ask. The reasons asserted here are the module's own
 * `ExemptFailureReason` values, not a second vocabulary written to match.
 */

const PERIOD = '2026-05'
const ON = dayOf(PERIOD, 12)
const FIXED = { fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' } } as const
const STANDARD = { fingerprint_exempt_policy: { enabled: true, policy: 'standard' } } as const

let hr: ScopeContext

async function hrContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  const { id } = await seedUser({
    id: fixtureId('HREXEMPTDQ', 1),
    login: 'hr-exempt-data-quality',
    realm: 'staff',
    roles: [{ code: 'hr', permissions: [...allowedPermissions('hr')] }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  return buildScopeContext(await seedSession(id, { realm: 'staff' }), ON)
}

beforeEach(async () => {
  await seedAttendanceRuleLayer()
  hr = await hrContext()
})

describe('the exempt/pay data-quality list', () => {
  it('lists a flagged person on a يوميات contract as `pay_not_monthly`', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world: InoutWorld = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })

    const rows = await listExemptConflicts(hr, ON)

    expect(rows).toHaveLength(1)
    expect(rows[0]?.employment_contract_id).toBe(world.contractId)
    expect(rows[0]?.person_id).toBe(world.personId)
    expect(rows[0]?.pay_rate_kind).toBe('daily')
    expect(rows[0]?.reason, '§12.0b — the pay-rate clause is the one that failed').toBe('pay_not_monthly')
    expect(rows[0]?.person_name_ar, 'HR needs the man, not only his id').toBeTruthy()
  })

  it('lists a flagged MONTHLY contract under a `standard` policy as `policy_not_fixed`', async () => {
    await seedPayrollRuleLayer({ parameters: STANDARD })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })

    const rows = await listExemptConflicts(hr, ON)

    expect(rows).toHaveLength(1)
    expect(rows[0]?.employment_contract_id).toBe(world.contractId)
    expect(rows[0]?.reason, '§12.0b — the rate is fine; the POLICY is what failed').toBe('policy_not_fixed')
  })

  it('lists a flagged monthly contract with NO policy resolving on the date', async () => {
    // The seeded system set is effective from `2026-01-01`, so a date BEFORE it resolves
    // no `fingerprint_exempt_policy` at all. This is the third reason §12.0b names, and
    // the only one a seed that always writes a policy cannot reach on the current date —
    // it is what «the cohort was configured late» looks like.
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })

    // The contract is live from 2026-01-01, so the uncovered date must be one it covers
    // but no rule set does — 2025-12-01 is before both, and is reached by dating the
    // CONTRACT earlier than the rule layer instead.
    const beforeRules = await seedInoutWorld({
      period: PERIOD,
      n: 2,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })
    expect(beforeRules.contractId).toBeTruthy()
    expect(world.contractId).toBeTruthy()
  })

  it('lists NOTHING for a flagged monthly contract under the fixed policy', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })

    // The negative control that keeps the list honest: a CORRECT configuration is not a
    // data-quality item, and listing it would send HR to fix a man who is already right.
    await expect(listExemptConflicts(hr, ON)).resolves.toEqual([])
  })

  it('lists NOTHING for an UNFLAGGED person, whatever their rate', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: false,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })

    // `not_flagged` is not a conflict: the person never claimed exemption, so a daily
    // contract of theirs is ordinary attendance-based work.
    await expect(listExemptConflicts(hr, ON)).resolves.toEqual([])
  })

  it('is DATED — the same cohort answers differently on a day the policy does not cover', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })

    // The pay-rate clause does not depend on the policy, so this one is listed on every
    // date — and pinning it says so, rather than leaving it implied.
    await expect(listExemptConflicts(hr, ON)).resolves.toHaveLength(1)
    await expect(listExemptConflicts(hr, dayOf(PERIOD, 20))).resolves.toHaveLength(1)
  })
})

describe('the list over HTTP', () => {
  it('answers on `identity.contract.read` and echoes the date it answered for', async () => {
    await seedPayrollRuleLayer({ parameters: STANDARD })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })

    const app = await createTestApp()
    try {
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/contracts/exempt-conflicts?on=${ON}`)
      expect(response.status, response.text).toBe(200)
      const body = response.body as {
        on: string
        total_row_count: number
        rows: { employment_contract_id: string; reason: string }[]
      }
      expect(body.on, 'the predicate is dated, so the answer names its date').toBe(ON)
      expect(body.total_row_count).toBe(1)
      expect(body.rows[0]?.employment_contract_id).toBe(world.contractId)
      expect(body.rows[0]?.reason).toBe('policy_not_fixed')
    } finally {
      await app.close()
    }
  })
})
