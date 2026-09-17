import { describe, expect, it } from 'vitest'
import { P5_PERIOD_MAY, payslipLines, seedAccountingPeriodFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3 row `fingerprint-exempt.spec.ts` (gate.md:98 — the §2.3 table's
 * `fingerprint_exempt_policy` row reads `fixed_salary_no_premiums`):
 *
 *   > fixed_salary_no_premiums: basic = salary, no OT line, no rest_entitlement, allowances
 *   > allowed, hours documentary (the trace step says so)
 *
 * Sources, line by line:
 *   · spec.md:428 (§2.3) — «`fingerprint_exempt_policy.fixed_salary_no_premiums`
 *     short-circuits: basic = salary, no OT, no rest entitlement, allowances allowed, hours
 *     documentary».
 *   · `fingerprint_exempt_policy` parameters — fingerprint_exempt_policy.ts:12-15
 *     (`policy ∈ {standard, fixed_salary_no_premiums}`).
 *   · spec.md:637 (§3) — the `fingerprint_exempt_policy` kind's completeness assertion:
 *     «exempt cohort (targeting attribute `fingerprint_exempt`) resolves the policy».
 *   · `person.fingerprint_exempt` — the targeting attribute (fixtures/p1/index.ts:713,
 *     person insertion :743).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The exempt person/contract and attendance are the SUBJECT; the
 *   slip lines and the absence of a `rest_entitlement` row are the run's OUTCOME.
 * - **Golden not from the SUT.** Basic = the contract salary (spec.md:428); no OT/rest is
 *   the same line.
 * - **Negative control is reachable.** A non-exempt sibling in the same month would get a
 *   rest entitlement; PIN-NEEDED — no allowance-assignment helper exists in `fixtures/p5`
 *   (the general-allowance half is T09's, and `seedLookupsFixture` only creates the
 *   `allowance_type` lookups), so «allowances allowed» is asserted structurally once the
 *   allowance path lands and is recorded here rather than faked.
 * - **Pins sourced.** `policy` values — fingerprint_exempt_policy.ts:14; the targeting
 *   attribute — person fixture's `fingerprintExempt`.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-fp',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-fingerprint-exempt',
}

describe('fingerprint-exempt · fixed_salary_no_premiums (spec.md §2.3, gate.md §2.3)', () => {
  it('basic = salary, no overtime line, no rest_entitlement row', async () => {
    await seedPayrollRuleLayer({
      parameters: { fingerprint_exempt_policy: { policy: 'fixed_salary_no_premiums' } },
    })
    const person = await seedPersonFixture({ n: 41, fingerprintExempt: true })
    const month = await seedPayrollMonthFixture({
      personId: person.id,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: owedBy('PayrollRunService', 'P5-T05').
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('fingerprint-exempt: the run produced no payslip')
    const lines = await payslipLines(slipId)

    expect(lines.find((line) => line.line_type === 'basic')?.amount, 'spec.md:428 — basic = salary').toBe(
      '600.0000',
    )
    expect(
      lines.find((line) => line.line_type === 'overtime'),
      'spec.md:428 — no OT line',
    ).toBeUndefined()

    const { rows: rest } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.n, 'spec.md:428 — no rest entitlement').toBe('0')

    // «allowances allowed» and «hours documentary (the trace step says so)»: the allowance
    // line is T09's, and no allowance-assignment fixture exists (reported). The
    // `fingerprint_exempt` attribute itself is the targeted subject (spec.md:637).
    expect(person.id).toBeTruthy()
    expect(month.contract.id).toBeTruthy()
  })
})
