import { describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import {
  createPayrollComputeJobHandler,
  createPayrollRunService,
  createSsAssessmentService,
} from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { capturePaymentRunApprovalBasisForTest, freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'

/**
 * Case H1 — `gate.md` §2.2 row `h1-abu-qdairi-cross-cycle-aggregation.spec.ts` (gate.md:65):
 *
 *   > two payouts, two channels, one month ⇒ one person; SS days aggregated;
 *   > both instructions visible
 *
 * Sources, line by line:
 *   · requirements.md:563 (case H1) — «Abu Qdairi: GAS May payroll (bank) + 65 shutdown hours
 *     (cash) in one month — two payouts, two channels, linked only by ref number».
 *   · spec.md:281-297 (§1.7) — `settlement` aggregates a person's slips across CONTRACTS and
 *     across a free-date cycle's halves into ONE payment entity, so «the multi-contract person
 *     receives ONE payment instruction».
 *   · spec.md:516-518 (§2.9) — SS days are `COUNT(DISTINCT entry_date)` across EVERY site,
 *     statement and cycle in the calendar month; BR-9b.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The run + job are the writers: the two department runs
 *   (`start({department_id, year_month})`, PD-400) price one contract each (PD-391) and their
 *   person-level passes write the ONE `ss_assessment`; `assemble` turns the seeded slips of
 *   the first `it` into the ONE settlement. A green assertion fails if a run stops assessing
 *   or a second run duplicates the person-month row.
 * - **Reaches the writer.** The first `it`'s two contracts, their payslips (SUBJECT —
 *   `seedPayslipFixture` is permitted for settlement specs) are the subject; the ONE assembled
 *   settlement is the service's outcome. The second `it`'s two seat-month attendance grids are
 *   the subject; the ONE assessment is the run's outcome (never `seedSsAssessmentFixture`).
 * - **Golden not from the SUT.** «one person, one month» is spec.md:288-297; «SS days aggregated
 *   across every site» is spec.md:516-518 / BR-9b.
 * - **Negative control is reachable.** Both payouts are seeded in the same month, so a second
 *   settlement for the same person-month is the reachable forbidden path (the UNIQUE
 *   `settlement_cycle_person_period`, 0510:56-58). The second run re-assesses the SAME
 *   person-month, so a duplicate assessment row is the reachable forbidden path (BR-9c).
 * - **Pins sourced.** gate.md:65; requirements.md:563; spec.md:281-297,516-518; 0510:56-58.
 * - **Tenancy probe: N/A.** In-process services, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-h1',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-h1-abu-qdairi',
}

async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p5-h1',
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.ss.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('H1 · Abu Qdairi — two payouts, two channels, one month, one person', () => {
  it('the two payouts assemble into ONE settlement carrying both payslips', async () => {
    await seedPayrollRuleLayer()
    const gas = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const shutdown = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      personId: gas.person.id,
      org: await seedOrgFixture({ n: 2 }),
      classify: false,
    })
    const gasPeriod = await seedAccountingPeriodFixture({
      departmentId: gas.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const shutdownPeriod = await seedAccountingPeriodFixture({
      departmentId: shutdown.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const gasRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: gasPeriod.id,
      status: 'completed',
    })
    const shutdownRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: shutdownPeriod.id,
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: gasRun.id,
      personId: gas.person.id,
      contractId: gas.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      isPrimary: true,
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '600.0000' }],
    })
    await seedPayslipFixture({
      payrollRunId: shutdownRun.id,
      personId: shutdown.person.id,
      contractId: shutdown.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '70.0000',
      deductions: '0.0000',
      net: '70.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 5 * HOUR, exactAmount: '70.0000' }],
    })

    await capturePaymentRunApprovalBasisForTest(gasRun.id)
    await capturePaymentRunApprovalBasisForTest(shutdownRun.id)
    await freezePaymentRunForTest(gasRun.id, CTX)
    await freezePaymentRunForTest(shutdownRun.id, CTX)

    const assembled = await createSettlementService().assemble(
      { period: P5_PERIOD_MAY, person_id: gas.person.id },
      CTX,
    )
    expect(
      assembled.settlement.payslip_ids,
      'both payouts (two channels, two contracts) assemble into ONE settlement (spec.md:288-297)',
    ).toHaveLength(2)
  })

  it('the shutdown days and the gas days aggregate into ONE SS assessment for the month', async () => {
    // The default rule layer, tax included: the second run's person-level pass finds the
    // primary slip in the OTHER department's run and RESERVES the person-month deductions
    // (PD-391 / INV-20) — it must not post a second SS or tax line, and it must not throw.
    await seedPayrollRuleLayer()

    // The person's PRIMARY contract: the GAS department's monthly contract, with 20 distinct
    // days (May 1–20). The run's person-level pass posts the person's ONE SS line here.
    const gas = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      workedDays: [],
      secondsByDay: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, 8 * HOUR])),
      ssEnrolled: true,
      ssRegisteredWage: '600.0000',
      primary: true,
    })
    const gasStarted = await createPayrollRunService().start(
      { department_id: gas.department.id, year_month: P5_PERIOD_MAY, version_kind: 'payment' },
      CTX,
    )
    await createPayrollComputeJobHandler().handle({
      run_id: gasStarted.run_id,
      actor_id: CTX.actorId,
      actor_role: CTX.actorRole,
      realm: 'staff',
      request_id: CTX.requestId,
    })

    // The SHUTDOWN department's daily contract on the SAME person: 6 distinct days
    // (May 19–24), of which 19–20 were already worked for the gas contract.
    const shutdown = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      workedDays: [],
      secondsByDay: Object.fromEntries(Array.from({ length: 6 }, (_, i) => [i + 19, 8 * HOUR])),
      personId: gas.person.id,
      org: await seedOrgFixture({ n: 2 }),
      ssEnrolled: true,
      ssRegisteredWage: '600.0000',
    })
    const shutdownStarted = await createPayrollRunService().start(
      { department_id: shutdown.department.id, year_month: P5_PERIOD_MAY, version_kind: 'payment' },
      CTX,
    )
    await createPayrollComputeJobHandler().handle({
      run_id: shutdownStarted.run_id,
      actor_id: CTX.actorId,
      actor_role: CTX.actorRole,
      realm: 'staff',
      request_id: CTX.requestId,
    })

    const assessments = await createSsAssessmentService().list(await readerContext(P5_PERIOD_MAY), {
      period: P5_PERIOD_MAY,
      page: 1,
      limit: 50,
    })
    const rows = assessments.rows.filter((row) => row.person_id === gas.person.id)
    expect(rows, 'one subscription per person per month — the days aggregate across sites (BR-9b)').toHaveLength(1)
    // BR-9b: COUNT(DISTINCT entry_date) over the person's records in the month, across
    // EVERY contract. Gas 20 days ∪ shutdown 6 days, May 19–20 shared = 24.
    expect(
      rows[0]?.aggregated_days,
      'COUNT(DISTINCT entry_date) across both contracts’ May grids (20 ∪ 6, two shared) = 24',
    ).toBe(24)

    // INV-20 / PD-391: two department runs, ONE ss_employee line for the person-month — the
    // run that holds the primary slip posts it, the other reserves and posts nothing.
    const { rows: ledger } = await ownerPool().query<{ line_type: string; status: string }>(
      `SELECT line_type, status FROM person_month_deduction
        WHERE person_id = $1 AND year_month = $2 AND line_type = 'ss_employee'`,
      [gas.person.id, P5_PERIOD_MAY],
    )
    expect(ledger, 'one ledger row per person-month-type (INV-20)').toHaveLength(1)
    expect(ledger[0]?.status, 'the primary’s run posted it').toBe('posted')
    const { rows: ssLines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line pl JOIN payslip p ON p.id = pl.payslip_id
        WHERE p.person_id = $1 AND p.period_ref = $2 AND pl.line_type = 'ss_employee'`,
      [gas.person.id, P5_PERIOD_MAY],
    )
    expect(ssLines[0]?.n, 'one ss_employee line across both runs’ slips, never two').toBe('1')
  })
})
