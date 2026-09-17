import { describe, expect, it } from 'vitest'
import type { OverrideSsAssessmentInput } from '@tajwal/contracts'
import {
  createPayrollComputeJobHandler,
  createPayrollRunService,
  createSsAssessmentService,
} from '../../../src/money/payroll/index.js'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **G3** — `cases/g/g3-enrollment-over-formula.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:56` (§2.2, Group G):
 *
 *   > `g3-enrollment-over-formula.spec.ts` | قصي 16 days unenrolled ⇒ 0; نديم 14 days
 *   > charged 45 by a person-scope override
 *
 * `docs/requirements.md:552` (case G3): «قصي الخوالده: 16 days, unenrolled ⇒ 0; 12–13
 * Egyptian daily workers never enrolled; نديم charged 45 at 14 days (below threshold,
 * matches external list)». `requirements.md:307` (BR-9e) and `spec.md:539` give the rule:
 * an unenrolled person with no override is NOT covered (`basis not_enrolled`), while a
 * person-scope override covers (`coverage_basis = enrolled_override`, one of
 * `SS_COVERAGE_BASES`). The 45.00 is 7.5 % of a 600.00 pot (BR-9, `SS_EMPLOYEE_RATE`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createSsAssessmentService()` throws
 *   `owedBy('SsAssessmentService', 'P5-T10')`; the run path throws
 *   `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The person, contracts and records are the SUBJECT; the
 *   assessment and its `employee_share` are produced by the run, and the enrolment override
 *   by `SsAssessmentService.override` — neither by a fixture.
 * - **Golden not from the SUT.** 16 days/0 and 14 days/45.00 (600 × 7.5 %) are
 *   requirements.md:552 and the statutory 7.5 % (`packages/contracts/src/common.ts:133`).
 * - **Negative control is reachable.** Case 1 seeds exactly 16 days for an UNENROLLED person,
 *   so the formula would cover him; only the enrolment flag keeps the share at 0.
 * - **Pins sourced.** gate.md:56; requirements.md:307,552; spec.md:247-255.
 * - **Tenancy probe: N/A.** In-process service/run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g3',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-g3-enrolment',
}

async function dailyMonth(ssEnrolled: boolean, days: number) {
  return seedPayrollMonthFixture({
    period: '2026-05',
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '25.0000',
    hoursPerDay: 8,
    ssEnrolled,
    ssRegisteredWage: '600.0000',
    workedDays: Array.from({ length: days }, (_, index) => index + 1),
  })
}

async function runPayment(departmentId: string): Promise<void> {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: '2026-05' })
  const started = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
  await createPayrollComputeJobHandler().handle({
    run_id: started.run_id,
    actor_id: CTX.actorId,
    actor_role: CTX.actorRole,
    realm: 'staff',
    request_id: CTX.requestId,
  })
}

describe('G3 · enrolment decides coverage over the day formula (BR-9a/BR-9e)', () => {
  it('قصي: 16 days and UNENROLLED ⇒ not covered, employee share 0', async () => {
    await seedPayrollRuleLayer()
    const month = await dailyMonth(false, 16)

    // RED HERE: `PayrollRunService is not implemented yet — P5-T05 owes it`.
    await runPayment(month.department.id)

    const { rows } = await ownerPool().query<{
      covered: boolean
      coverage_basis: string
      employee_share: string | null
    }>(
      `SELECT covered, coverage_basis, employee_share::text AS employee_share
         FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
      [month.person.id],
    )
    expect(rows[0]?.covered, 'an unenrolled person is not covered even above the threshold').toBe(false)
    expect(rows[0]?.coverage_basis).toBe('not_enrolled')
    expect(rows[0]?.employee_share).toBe('0.0000')
  })

  it('نديم: 14 days charged 45.00 by a person-scope enrolment override', async () => {
    await seedPayrollRuleLayer()
    const month = await dailyMonth(false, 14)
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'G3ENROL' })

    // The person-scope override: the external enrolment list beats the formula (case G3).
    const body: OverrideSsAssessmentInput = {
      pot: '600.0000',
      coverage_basis: 'enrolled_override',
      reason_code_id: reasonCodeId,
      note: 'قائمة الشمول الخارجية — نديم',
    }
    // The P-8 action PROPOSES the person-month override; a second actor approves it
    // (BR-16) and only then does the run honour it (PD-396).
    const proposed = await createSsAssessmentService().override(month.person.id, '2026-05', body, CTX)
    await createOverrideService().approve(proposed.override_id, 'p5-g3-approver', 'قائمة الشمول الخارجية')

    await runPayment(month.department.id)

    const { rows } = await ownerPool().query<{ covered: boolean; employee_share: string | null }>(
      `SELECT covered, employee_share::text AS employee_share
         FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
      [month.person.id],
    )
    expect(rows[0]?.covered).toBe(true)
    // 600.00 × 7.5 % = 45.0000
    expect(rows[0]?.employee_share).toBe('45.0000')
  })
})
