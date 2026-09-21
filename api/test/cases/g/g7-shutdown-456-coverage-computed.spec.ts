import { describe, expect, it } from 'vitest'
import type { SsAssessmentsQuery } from '@tajwal/contracts'
import {
  createPayrollComputeJobHandler,
  createPayrollRunService,
  createSsAssessmentService,
} from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'

/**
 * Case **G7** — `cases/g/g7-shutdown-456-coverage-computed.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:60` (§2.2, Group G):
 *
 *   > `g7-shutdown-456-coverage-computed.spec.ts` | coverage per calendar month on distinct
 *   > days; the count of workers ≥ 16 in April and in May is a number the report states
 *
 * `docs/requirements.md:556` (case G7): «Shutdown: no SS at all across 456 rows |
 * casual-labor SS policy (س39)». `requirements.md:308` (BR-9d, second paragraph): «the system
 * can finally report **how many of the 456 crossed 16 days in a single month** — a number
 * nobody holds today». `spec.md:539`: «the harness reports how many crossed 16 in a single
 * month (§8.2 row 7)». `docs/PRD.md:2410` (§8.2 row 7) marks the figure
 * **computed_from_fixture, reported** — so the spec asserts the REPORT's shape and its row
 * count, never a number hand-typed from the file.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')`; `createSsAssessmentService()` throws
 *   `owedBy('SsAssessmentService', 'P5-T10')`.
 * - **Reaches the writer.** The cohort's records are the SUBJECT; the report rows are read
 *   back through `SsAssessmentService.list`, never seeded.
 * - **Golden not from the SUT.** The 16-day threshold and «distinct days in a calendar
 *   month» are requirements.md:303,308; the shape `{rows, total_row_count}` is
 *   `ssAssessmentsResponseSchema` (INV-9, CONVENTIONS §4).
 * - **Negative control is reachable.** The cohort carries one worker at 16 days and one at 15,
 *   so the report's count is falsifiable in both directions.
 * - **Pins sourced.** gate.md:60; requirements.md:303,308,556; PRD.md:2410; spec.md:525-539.
 * - **Tenancy probe: N/A.** In-process run/report, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g7',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-g7-shutdown-coverage',
}

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-g7-reader',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.ss.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('G7 · the shutdown SS coverage is COMPUTED and the report states its count', () => {
  it('a يوميات cohort reports per-worker distinct days and the ≥16 count with its row count', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    // A two-worker stand-in for the 456-row shutdown: one crosses 16, one does not.
    const crossings = [16, 15] as const
    for (const days of crossings) {
      await seedPayrollMonthFixture({
        period: P5_PERIOD_MAY,
        attendanceType: 'يوميات',
        payRateKind: 'daily',
        payRate: '18.0000',
        hoursPerDay: 8,
        org,
        departmentId: org.openDepartmentId,
        workedDays: Array.from({ length: days }, (_, index) => index + 1),
      })
    }
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: `PayrollRunService is not implemented yet — P5-T05 owes it`.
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

    // RED HERE: `SsAssessmentService is not implemented yet — P5-T10 owes it`.
    const query: SsAssessmentsQuery = { period: P5_PERIOD_MAY, page: 1, limit: 50 }
    const report = await createSsAssessmentService().list(await readerContext(`${P5_PERIOD_MAY}-31`), query)

    // The REPORT's shape, not a hand-typed 456: every list states its row count (INV-9).
    expect(report.total_row_count).toBe(crossings.length)
    expect(report.rows).toHaveLength(crossings.length)
    expect(report.rows.every((row) => typeof row.aggregated_days === 'number')).toBe(true)
    expect(report.rows.every((row) => typeof row.coverage_basis === 'string')).toBe(true)
    // The number nobody held: workers whose distinct days crossed 16 in the calendar month.
    const crossed = report.rows.filter((row) => row.aggregated_days >= 16).length
    expect(crossed).toBe(1)
  })
})
