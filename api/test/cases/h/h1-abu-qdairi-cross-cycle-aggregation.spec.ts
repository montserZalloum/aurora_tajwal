import { describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createSsAssessmentService } from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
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
 * - **Red for the right reason.** `createSettlementService().assemble` throws
 *   `owedBy('SettlementService', 'P5-T13')`; `createSsAssessmentService().list` throws
 *   `owedBy('SsAssessmentService', 'P5-T10')`.
 * - **Reaches the writer.** The two contracts, their payslips (SUBJECT — `seedPayslipFixture`
 *   is permitted for settlement specs) and the two seat-month attendance grids are the subject;
 *   the ONE assembled settlement and the ONE assessment are the services' outcomes.
 * - **Golden not from the SUT.** «one person, one month» is spec.md:288-297; «SS days aggregated
 *   across every site» is spec.md:516-518 / BR-9b.
 * - **Negative control is reachable.** Both payouts are seeded in the same month, so a second
 *   settlement for the same person-month is the reachable forbidden path (the UNIQUE
 *   `settlement_cycle_person_period`, 0510:56-58).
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
    })
    const shutdownRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: shutdownPeriod.id,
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

    // RED HERE: `SettlementService is not implemented yet — P5-T13 owes it`.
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
    await seedPayrollRuleLayer()
    const gas = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '600.0000',
    })
    await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      hoursPerDay: 8,
      personId: gas.person.id,
      org: await seedOrgFixture({ n: 2 }),
      ssEnrolled: true,
      ssRegisteredWage: '600.0000',
    })

    // RED HERE: `SsAssessmentService is not implemented yet — P5-T10 owes it`.
    const assessments = await createSsAssessmentService().list(await readerContext(P5_PERIOD_MAY), {
      period: P5_PERIOD_MAY,
    })
    const rows = assessments.rows.filter((row) => row.person_id === gas.person.id)
    expect(rows, 'one subscription per person per month — the days aggregate across sites (BR-9b)').toHaveLength(1)
  })
})
