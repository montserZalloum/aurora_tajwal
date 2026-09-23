import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { readPaidSecondsByPerson } from '../../../src/money/payroll/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'

/**
 * Phase-7 gate for P7-T12's payroll-owned reconciliation read (spec §2.13; R-7).
 *
 * A period stores one payslip per (payroll_run, employment_contract), not one payslip per
 * period (`0503_payroll_run.sql:30-45`; `0504_payslip.sql:72`). The read must select the
 * current completed/frozen run payment-first, then post_audit, then audit, with the highest
 * sequence inside that version. Failed and run-halted versions are not current; a halted
 * payslip is also excluded from paid hours.
 *
 * ONE CASE: the first period has completed audit + frozen payment rows carrying the same hour,
 * and must count 3,600 seconds once. The second has only failed/halted runs and must count zero;
 * the third has a selected completed run whose payslip is halted and must also count zero.
 */

const COUNTED_PERIOD = '2026-07'
const FAILED_RUN_PERIOD = '2026-08'
const HALTED_PAYSLIP_PERIOD = '2026-09'
const PAID_SECONDS = 3600
const LINE_AMOUNT = '1.0000'

describe('P7 gate · reconciliation paid hours selects the current payroll run', () => {
  it('counts audit/payment hours once and excludes failed, halted runs and halted payslips', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture({ n: 1 })
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1 })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      billingTitleId: lookups.billingTitleId,
    })
    const personRef = person.masterJobNumber
    if (personRef === null) throw new Error('fixture person has no master job number')

    const read = (period: string) =>
      readPaidSecondsByPerson({
        legalEntityId: org.legalEntityId,
        siteId: org.siteId,
        personRefs: [personRef],
        period,
      })

    const countedPeriodId = (
      await seedAccountingPeriodFixture({
        departmentId: org.openDepartmentId,
        yearMonth: COUNTED_PERIOD,
      })
    ).id
    const auditRun = await seedPayrollRunFixture({
      accountingPeriodId: countedPeriodId,
      versionKind: 'audit',
      sequence: 1,
      status: 'completed',
    })
    const paymentRun = await seedPayrollRunFixture({
      accountingPeriodId: countedPeriodId,
      versionKind: 'payment',
      sequence: 1,
      status: 'frozen',
    })
    for (const payrollRunId of [auditRun.id, paymentRun.id]) {
      await seedPayslipFixture({
        payrollRunId,
        personId: person.id,
        contractId: contract.id,
        periodRef: COUNTED_PERIOD,
        gross: LINE_AMOUNT,
        deductions: '0.0000',
        net: LINE_AMOUNT,
        lines: [
          {
            lineType: 'basic',
            hourClass: 'basic',
            quantitySeconds: PAID_SECONDS,
            exactAmount: LINE_AMOUNT,
          },
        ],
      })
    }

    const counted = await read(COUNTED_PERIOD)
    expect(counted.get(personRef)?.eq(new Dec(PAID_SECONDS))).toBe(true)

    const failedRunPeriodId = (
      await seedAccountingPeriodFixture({
        departmentId: org.openDepartmentId,
        yearMonth: FAILED_RUN_PERIOD,
      })
    ).id
    const failedRun = await seedPayrollRunFixture({
      accountingPeriodId: failedRunPeriodId,
      versionKind: 'audit',
      sequence: 1,
      status: 'failed',
    })
    const haltedRun = await seedPayrollRunFixture({
      accountingPeriodId: failedRunPeriodId,
      versionKind: 'payment',
      sequence: 1,
      status: 'halted',
    })
    for (const payrollRunId of [failedRun.id, haltedRun.id]) {
      await seedPayslipFixture({
        payrollRunId,
        personId: person.id,
        contractId: contract.id,
        periodRef: FAILED_RUN_PERIOD,
        gross: LINE_AMOUNT,
        deductions: '0.0000',
        net: LINE_AMOUNT,
        lines: [
          {
            lineType: 'basic',
            hourClass: 'basic',
            quantitySeconds: PAID_SECONDS,
            exactAmount: LINE_AMOUNT,
          },
        ],
      })
    }

    const failedOrHalted = await read(FAILED_RUN_PERIOD)
    expect(failedOrHalted.has(personRef)).toBe(false)

    const haltedPayslipPeriodId = (
      await seedAccountingPeriodFixture({
        departmentId: org.openDepartmentId,
        yearMonth: HALTED_PAYSLIP_PERIOD,
      })
    ).id
    const completedRun = await seedPayrollRunFixture({
      accountingPeriodId: haltedPayslipPeriodId,
      versionKind: 'payment',
      sequence: 1,
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: completedRun.id,
      personId: person.id,
      contractId: contract.id,
      periodRef: HALTED_PAYSLIP_PERIOD,
      gross: LINE_AMOUNT,
      deductions: '0.0000',
      net: LINE_AMOUNT,
      status: 'halted',
      haltReason: 'continuity',
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: PAID_SECONDS,
          exactAmount: LINE_AMOUNT,
        },
      ],
    })

    const haltedPayslip = await read(HALTED_PAYSLIP_PERIOD)
    expect(haltedPayslip.has(personRef)).toBe(false)
  })
})
